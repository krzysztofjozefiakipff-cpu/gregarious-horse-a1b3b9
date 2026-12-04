import {refreshFleetLeads} from './scripts/fleet-leads.mjs';
import {scanSocialLeads} from './scripts/social-leads.mjs';
import {createAssistant,createTranscriber,createWebAssistant,createModerator,createFoxSpeech} from './scripts/assistant.mjs';
import {execFile,spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {extractLessonText} from './scripts/lesson-text.mjs';
import {localIdentity, sharedAdmin} from './identity.mjs';
import worker from './dist/server/index.js';

const previewOrigin = 'https://lejek.carvamo.com';
const allowedHosts = new Set(['lejek.carvamo.com', 'biegwyzej.pl', 'www.biegwyzej.pl']);
const accounts = 'http://carvamo-accounts-staging:8000';
const database = new DatabaseSync(process.env.LEJEK_DB ?? '/data/lejek.sqlite');
database.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
for (const file of ['0000_lejek','0001_daily','0002_bieg','0003_sidebar','0004_enable_meme','0005_meme_assignments','0006_meme_feedback','0007_giphy','0008_review_plans','0009_daily_lessons','0010_dealer_groups','0011_meme_votes','0012_manager_salons','0013_account_roles','0014_archived_users','0015_identity','0016_report_exclusions','0017_salon_plans','0018_plan_approvals','0019_source_plans','0020_password_resets','0021_daily_drafts','0022_lesson_packs','0023_work_calendar','0024_seller_source_profiles','0025_archive_report_periods','0026_direct_salon_plans','0027_salon_plan_change_requests','0029_user_contact_details','0031_dealer_group_brand','0032_management_reports','0033_daily_briefings','0034_briefing_result_corrections','0037_briefing_signoffs','0038_briefing_day_resolutions','0039_dealer_group_theme','0040_communication','0041_user_feedback','0046_social_leads','0047_social_lead_phrases','0048_social_lead_progress']) {
  database.exec(readFileSync('drizzle/'+file+'.sql','utf8').replaceAll('CREATE TABLE ', 'CREATE TABLE IF NOT EXISTS '));
}
if (!database.prepare("SELECT sql FROM sqlite_schema WHERE name='work_calendar'").get().sql.includes("'sick'")) {
  database.exec('BEGIN IMMEDIATE');
  try {
    database.exec(readFileSync('drizzle/0028_work_calendar_absence_kinds.sql','utf8'));
    database.exec('COMMIT');
  } catch(error) { database.exec('ROLLBACK'); throw error; }
}
const dailyArchiveReady=database.prepare("SELECT 1 FROM sqlite_schema WHERE name='archive_report_days'");
if (!dailyArchiveReady.get()) {
  database.exec('BEGIN IMMEDIATE');
  try {
    if (!dailyArchiveReady.get()) {
      database.exec(readFileSync('drizzle/0030_archive_report_days.sql','utf8'));
      const rolloutDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw'}).format(new Date());
      database.prepare(`INSERT INTO archive_report_days (email,first_excluded_day)
        SELECT email,date(?,'+1 day') FROM archived_users a WHERE NOT EXISTS (
          SELECT 1 FROM archive_report_days p WHERE p.email=a.email AND p.restored_day IS NULL
        )`).run(rolloutDay);
    }
    database.exec('COMMIT');
  } catch(error) { database.exec('ROLLBACK'); throw error; }
}
database.exec('BEGIN IMMEDIATE');
try {
  if (!database.prepare('PRAGMA table_info(daily_drafts)').all().some(column=>column.name==='saved_at')) {
    database.exec(readFileSync('drizzle/0035_daily_draft_saved_at.sql','utf8'));
  }
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='salon_life_posts'").get()) {
    database.exec(readFileSync('drizzle/0036_salon_life.sql','utf8'));
  }
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='communication_departments'").get()) {
    database.exec(readFileSync('drizzle/0041_communication_departments.sql','utf8'));
  }
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='communication_department_members'").get()) {
    database.exec(readFileSync('drizzle/0042_organization_roles.sql','utf8'));
  }
  if (!database.prepare('PRAGMA table_info(communication_departments)').all().some(column=>column.name==='salon')) {
    database.exec(readFileSync('drizzle/0043_salon_carwashes.sql','utf8'));
  }
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='communication_mail_outbox'").get()) {
    database.exec(readFileSync('drizzle/0045_communication_mail.sql','utf8'));
  }
  if (!database.prepare('PRAGMA table_info(lejek_sessions)').all().some(column=>column.name==='remembered')) {
    database.exec(readFileSync('drizzle/0044_remembered_sessions.sql','utf8'));
  }
  if (!database.prepare("SELECT 1 FROM pragma_table_info('social_lead_scan_progress') WHERE name='unavailable_sources'").get()) {
    database.exec(readFileSync('drizzle/0049_social_lead_coverage.sql','utf8'));
    database.exec('UPDATE social_lead_scans SET next_at=0');
  }
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='fleet_lead_scan'").get()) {
    database.exec(readFileSync('drizzle/0050_fleet_lead_feed.sql','utf8'));
    database.exec('UPDATE social_lead_scans SET next_at=0');
  }
  database.exec('COMMIT');
} catch(error) { database.exec('ROLLBACK'); throw error; }
const aiKey=process.env.OPENAI_API_KEY?.trim();
const transcribe=createTranscriber(aiKey);
const foxSpeech=createFoxSpeech(aiKey);
const moderate=createModerator(aiKey);
const webAssist=createWebAssistant({key:aiKey,model:process.env.LEJEK_AI_MODEL||undefined});
const assist=createAssistant({key:aiKey,model:process.env.LEJEK_AI_MODEL||undefined});
const reportAssist=createAssistant({key:aiKey,model:process.env.LEJEK_AI_MODEL||undefined,concurrency:2,queueSize:2,budgetMs:12000});
const GIPHY_API_KEY=process.env.GIPHY_API_KEY?.trim()||'';
const DB = {
  prepare(sql) {
    return {bind(...args) {
      const statement=database.prepare(sql);
      return {
        all:()=>({results:statement.all(...args)}),
        first:()=>statement.get(...args),
        run:()=>({meta:statement.run(...args)})
      };
    }};
  },
  async batch(statements) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const results=statements.map(statement=>statement.run());
      database.exec('COMMIT');
      return results;
    }
    catch(error) {database.exec('ROLLBACK'); throw error;}
  }
};
const identity=localIdentity(database,DB);
const cookie='__Host-lejek';
const cookieOptions='; Path=/; HttpOnly; Secure; SameSite=Strict';
const sessionCookie=(token,maxAge)=>cookie+'='+token+cookieOptions+'; Max-Age='+maxAge;
const feedback='<link rel="stylesheet" href="/control-feedback.css"><script defer src="/control-feedback.js"></script>';
const publicPages = new Map([
  ['/', ['text/html', readFileSync('public/home.html', 'utf8').replace('</head>',feedback+'</head>')]],
  ['/home.css', ['text/css', readFileSync('public/home.css', 'utf8')]],
  ['/showroom-jaecoo-8.webp', ['image/webp', readFileSync('public/showroom-jaecoo-8.webp')]],
  ['/fox-mascot.webp', ['image/webp', readFileSync('public/fox-mascot.webp')]],
  ['/favicon.ico', ['image/x-icon', readFileSync('public/favicon.ico')]],
  ['/favicon.svg', ['image/svg+xml', readFileSync('public/favicon.svg')]],
  ['/control-feedback.css', ['text/css', readFileSync('public/control-feedback.css', 'utf8')]],
  ['/control-feedback.js', ['application/javascript', readFileSync('public/control-feedback.js', 'utf8')]],
  ['/theme.css', ['text/css', readFileSync('public/theme.css', 'utf8')]]
]);
const loginPage = `<!doctype html>
<html lang="pl" class="lejek-app">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
  <meta name="theme-color" content="#52294f">
  <title>AUTH_TITLE</title>
  <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any">
  <link rel="stylesheet" href="/theme.css">
  ${feedback}
  <style>
    body { min-height: 100dvh; display: flow-root; background: linear-gradient(160deg, var(--accent-ink), var(--primary)); }
    .login { width: min(100%, 480px); margin: clamp(24px, 10vh, 96px) auto; padding: 0 16px; }
    .login-card { background: white; border: 1px solid var(--line); border-radius: 14px; padding: clamp(20px, 6vw, 36px); box-shadow: 0 20px 55px #0004; }
    .product-brand { font-weight: 750; font-size: 1.125rem; }
    .login-card .product-brand { margin-bottom: 16px; }
    form, label { display: grid; gap: 6px; }
    form { gap: 16px; }
    label { font-weight: 700; }
    input, button { min-width: 0; min-height: 48px; border-radius: 8px; padding: 10px 12px; font: inherit; }
    input { background: white; border: 1px solid var(--muted); color: var(--ink); }
    .remember-device { display: flex; align-items: center; gap: 10px; min-height: 44px; }
    .remember-device input { min-height: 0; width: 20px; height: 20px; flex-shrink: 0; margin: 0; }
    .remember-device small { display: block; font-weight: 400; }
    button { background: var(--primary); color: white; border: 0; font-weight: 750; cursor: pointer; }
    button:hover { background: var(--accent-ink); }
    [role="alert"] { color: var(--error); margin: 0; }
  </style>
</head>
<body>
  <main class="login">
    <section class="login-card" aria-labelledby="login-heading">
      <a class="product-brand" style="text-decoration:none" href="/"><span class="product-mark" aria-hidden="true"></span><span class="product-wordmark">biegwyzej.pl</span></a>
      <h1 class="screen-title" id="login-heading">AUTH_TITLE</h1>
      <form method="post" action="AUTH_ACTION">
        <input type="hidden" name="csrf" value="LOGIN_CSRF">
        AUTH_FIELDS
        LOGIN_ERROR
        <button>AUTH_BUTTON</button>
      </form>
      <p>AUTH_LINKS</p>
    </section>
  </main>
</body>
</html>`;
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
const reply = (text,status=200,extra={})=>new Response(text,{status,headers:{...headers,...extra}});
const redirect=(to,extra={})=>reply(null,303,{Location:to,...extra});
const loginCsrfCookie='__Host-lejek-login';
const emailField='<label>E-mail<input name="email" type="email" autocomplete="username" maxlength="254" required></label>';
const currentField='<label>Obecne hasło<input name="password" type="password" autocomplete="current-password" maxlength="512" required></label>';
const rememberField='<label class="remember-device"><input type="checkbox" name="remember" value="1"><span>Pozostań zalogowany<small>Na własnym urządzeniu. Sesja odnawia się podczas korzystania i wygasa po 30 dniach bez aktywności.</small></span></label>';
const newFields='<label>Nowe hasło (min. 8 znaków)<input name="new_password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>'+
  '<label>Powtórz nowe hasło<input name="confirm_password" type="password" autocomplete="new-password" minlength="8" maxlength="128" required></label>';
const forms={
  '/login':['Zaloguj się do Bieg Wyżej','Zaloguj się',emailField+currentField.replace('Obecne hasło','Hasło')+rememberField],
  '/change-password':['Zmień hasło','Zapisz nowe hasło',emailField+currentField+newFields],
  '/forgot-password':['Nie pamiętam hasła','Wyślij link do resetu',emailField],
  '/reset-password':['Ustaw nowe hasło','Zapisz nowe hasło',newFields]
};
const localResetToken=/^[a-f0-9]{64}$/;
const sharedResetToken=/^shared-[\w.-]{1,1024}$/;
const validResetToken=token=>localResetToken.test(token)||sharedResetToken.test(token);
const smtpReady=Boolean(process.env.RESET_SMTP_HOST&&process.env.INVITE_SMTP_PASSWORD);
const inviteReady=smtpReady;
let activeMailJobs=0;

function loginForm(csrf,message='',status=200,path='/login',token='') {
  const [title,button,fields]=forms[path];
  const link=path==='/login'
    ?'<a href="/change-password">Zmień hasło</a> · <a href="/forgot-password">Nie pamiętam hasła</a>'
    :'<a href="/login">Wróć do logowania</a>';
  const hidden=validResetToken(token)?'<input type="hidden" name="token" value="'+token+'">':'';
  const page=loginPage.replaceAll('AUTH_TITLE',title).replace('AUTH_ACTION',path).replace('AUTH_FIELDS',fields+hidden)
    .replace('AUTH_BUTTON',button).replace('AUTH_LINKS',link).replace('LOGIN_CSRF',csrf)
    .replace('LOGIN_ERROR',message?'<p role="'+(status>=400?'alert':'status')+'">'+message+'</p>':'');
  return reply(page,status,{
    'Content-Type':'text/html; charset=utf-8',
    'Set-Cookie':loginCsrfCookie+'='+csrf+cookieOptions+'; Max-Age=1800',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
  });
}
function sendReset(email,token) {
  if (!smtpReady||activeMailJobs>=4) return;
  const mail=spawn('python3',['scripts/reset-mail.py'],{stdio:['pipe','ignore','ignore'],timeout:15000});
  activeMailJobs++;
  mail.stdin.on('error',()=>{});
  mail.on('error',()=>{console.error('Bieg Wyżej password reset delivery failed');});
  mail.on('close',code=>{
    activeMailJobs--;
    if (code!==0) console.error('Bieg Wyżej password reset delivery failed');
  });
  mail.stdin.end(JSON.stringify([email,'https://biegwyzej.pl/reset-password?token='+token]));
}
async function sendInvitation(email,inviter,roles) {
  if (!inviteReady||activeMailJobs>=4) return false;
  const token=identity.issueReset(email,24*60*60_000);
  if (!token) return false;
  const delivered=await new Promise(resolve=>{
    const mail=spawn('python3',['scripts/reset-mail.py','--invite'],{stdio:['pipe','ignore','inherit'],timeout:15000});
    activeMailJobs++;
    mail.stdin.on('error',()=>{});
    mail.on('error',()=>resolve(false));
    mail.on('close',code=>{activeMailJobs--;resolve(code===0);});
    mail.stdin.end(JSON.stringify([email,'https://biegwyzej.pl/reset-password?token='+token,inviter,roles]));
  });
  if (!delivered) identity.discardReset(token);
  return delivered;
}
async function accountsPost(path,body,token) {
  const headers={'Content-Type':'application/json'};
  if (token) headers.Authorization='Bearer '+token;
  return fetch(accounts+path,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
}
async function adminAccount(token) {
  const response=await fetch(accounts+'/api/auth/me',{
    headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)
  });
  if (response.status>=500) throw new Error('Shared administrator authentication unavailable');
  if (!response.ok) return null;
  const {account}=await response.json();
  return account?.email===sharedAdmin&&account?.role==='admin'?account:null;
}
const runReportCommand=promisify(execFile);

async function reportPreviewPages(pdf) {
  const directory=await mkdtemp(join(tmpdir(),'lejek-report-'));
  try {
    const input=join(directory,'report.pdf');
    await writeFile(input,pdf);
    await runReportCommand('pdftoppm',['-jpeg','-r','125',input,join(directory,'page')],{timeout:20000});
    const files=(await readdir(directory)).filter(name=>/^page-\d+\.jpg$/.test(name))
      .sort((first,second)=>Number.parseInt(first.slice(5),10)-Number.parseInt(second.slice(5),10));
    if (!files.length) throw new Error('Nie znaleziono stron raportu');
    const pages=[];
    for (const file of files) {
      pages.push('data:image/jpeg;base64,'+(await readFile(join(directory,file))).toString('base64'));
    }
    return pages;
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
}

async function reportConclusions(report) {
  const fallback='Analiza Liska jest chwilowo niedostępna. Wykresy i tabele powyżej zawierają dane z raportu.';
  if (!reportAssist) return {text:fallback,ai:false};
  const {type}=report;
  const facts=worker.reportAnalysisFacts(report);
  const started=Date.now();
  try {
    const text=await reportAssist(
      'Napisz do czterech krótkich akapitów wniosków na koniec raportu zarządczego. Nie dodawaj tytułu. '+
      'Wskaż najistotniejsze odchylenia od planu lub tempa, ryzyka i działania dla kierownika. '+
      'W raporcie marketingowym oceń konwersję według źródeł i uwzględnij liczebność prób. '+
      worker.reportAnalysisRules,
      facts);
    return text?{text,ai:true}:{text:fallback,ai:false};
  } catch (error) {
    const reason=error.name==='TimeoutError'?'timeout'
      :error.message==='Assistant busy'?'busy'
      :error.message==='Assistant output missing'?'missing-output'
      :/^AI HTTP \d{3}$/.test(error.message)?error.message:'request-failed';
    console.warn('Wnioski Liska do PDF:',{type,reason,elapsedMs:Date.now()-started});
    return {text:fallback,ai:false};
  }
}

let activeReportPdfs=0;
async function downloadReportPdf(response,url) {
  const report=await response.json();
  const selected=new Set(url.searchParams.getAll('salon'));
  const daily=report.type==='daily';
  if (selected.size) report.salons=report.salons.filter(row=>selected.has(row.salon));
  if (!report.salons.length) return Response.json({error:'Brak salonów do eksportu.'},{status:400,headers});
  if (activeReportPdfs>=4) return Response.json({error:'Eksport jest zajęty. Spróbuj ponownie za chwilę.'},{status:503,headers});
  activeReportPdfs++;
  try {
    const conclusions=await reportConclusions(report);
    report.conclusions=conclusions.text;
    report.conclusionsAI=conclusions.ai;
    const pdf=await new Promise((resolve,reject)=>{
      const child=spawn('python3',['scripts/management-report-pdf.py'],{stdio:['pipe','pipe','inherit'],timeout:20000});
      const chunks=[];
      child.stdout.on('data',chunk=>chunks.push(chunk));
      child.stdin.on('error',reject);
      child.on('error',reject);
      child.on('close',code=>code===0?resolve(Buffer.concat(chunks)):reject(new Error('Błąd generatora PDF')));
      child.stdin.end(JSON.stringify(report));
    });
    if (url.searchParams.get('preview')==='pages') {
      return Response.json({pages:await reportPreviewPages(pdf)},{headers});
    }
    const slug=report.salons.length===1?report.salons[0].salon.toLowerCase().replaceAll('ł','l').normalize('NFD')
      .replace(/[^\p{ASCII}]/gu,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,100):'';
    const filename=daily?'bieg-wyzej-raport-dzienny-'+(slug||'wszystkie-salony')+'-'+report.reportDay
      :report.type==='briefing'?'bieg-wyzej-odprawa-'+(slug?slug+'-':'')+report.today:'bieg-wyzej-'+report.type+'-'+(slug?slug+'-':'')+report.month;
    const disposition=url.searchParams.get('disposition')==='inline'?'inline':'attachment';
    return reply(pdf,200,{'Content-Type':'application/pdf','Content-Length':String(pdf.length),
      'Content-Disposition':disposition+'; filename="'+filename+'.pdf"',
      ...(daily?{'X-Lejek-Report-Layout':'daily-plans'}:{})});
  } catch (error) {
    console.error('Eksport PDF:',error.message);
    return Response.json({error:url.searchParams.get('preview')==='pages'?'Nie udało się przygotować podglądu raportu.':'Nie udało się przygotować PDF.'},{status:500,headers});
  } finally {
    activeReportPdfs--;
  }
}

async function handle(request) {
  const {pathname:path,origin}=new URL(request.url);
  if (path==='/healthz' && request.method==='GET') {
    database.prepare('SELECT 1 FROM daily_results LIMIT 1').all();
    return reply('lejek-ok',200,{'X-Lejek-Release':process.env.LEJEK_RELEASE??'local','X-Lejek-AI':assist?'configured':'missing','X-Lejek-Giphy':GIPHY_API_KEY?'configured':'missing','X-Lejek-Reset-Mail':smtpReady?'configured':'missing','X-Lejek-Invite-Mail':inviteReady?'configured':'missing'});
  }
  const publicPage = publicPages.get(path);
  if (publicPage && (request.method === 'GET' || request.method === 'HEAD')) {
    const [type, body] = publicPage;
    const response = reply(request.method === 'HEAD' ? null : body, 200, {
      'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type
    });
    if (path === '/' && new URL(request.url).hostname === 'biegwyzej.pl') {
      response.headers.delete('X-Robots-Tag');
    }
    return response;
  }
  const token=request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-lejek=([\w.-]{1,4096})(?:;|$)/)?.[1];
  const localToken=token?.match(/^bw-([a-f0-9]{64})$/)?.[1];
  const sharedToken=token?.startsWith('shared-')?token.slice(7):null;
  const sessionAccount=async()=>localToken?identity.account(localToken):sharedToken?adminAccount(sharedToken):null;
  const renewSession=response=>{
    if (!localToken) return response;
    const maxAge=identity.renewRememberedSession(localToken);
    if (!maxAge) return response;
    const renewedHeaders=new Headers(response.headers);
    renewedHeaders.append('Set-Cookie',sessionCookie('bw-'+localToken,maxAge));
    return new Response(response.body,{status:response.status,headers:renewedHeaders});
  };
  if (Object.hasOwn(forms,path)) {
    const csrf=request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-lejek-login=([a-f0-9]{64})(?:;|$)/)?.[1];
    const render=(message='',status=200,token='')=>loginForm(csrf??randomBytes(32).toString('hex'),message,status,path,token);
    if (request.method==='GET') {
      const params=new URL(request.url).searchParams;
      if (path==='/login'&&params.get('password')==='changed') return render('Hasło zostało zapisane. Zaloguj się ponownie.');
      if (path==='/login') {
        const account=await sessionAccount().catch(()=>null);
        if (account?.id&&account?.email) return renewSession(redirect('/daily.html'));
      }
      if (path==='/reset-password') {
        const token=params.get('token')??'';
        return validResetToken(token)?render('',200,token):render('Link do resetu jest nieprawidłowy.',400);
      }
      return render();
    }
    if (request.method!=='POST') return reply('Niedozwolone żądanie',405,{Allow:'GET, POST'});
    const form=new URLSearchParams(await request.text());
    const source=request.headers.get('Origin');
    const token=form.get('token')??'';
    // Browsers can send Origin: null for form posts under Referrer-Policy: no-referrer.
    // Those posts still need the form token and the matching host-only cookie.
    if (!csrf||csrf!==form.get('csrf')||(source&&source!=='null'&&source!==origin)) return render('Formularz wygasł. Spróbuj ponownie.',403,token);
    const email=(form.get('email')??'').trim().toLowerCase();
    const password=form.get('password')??'';
    const newPassword=form.get('new_password')??'';
    const validEmail=email.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const changed=()=>redirect('/login?password=changed',{'Set-Cookie':cookie+'='+cookieOptions+'; Max-Age=0'});
    if (path==='/change-password'||path==='/reset-password') {
      if ([...newPassword].length<8||newPassword.length>128) return render('Nowe hasło musi mieć od 8 do 128 znaków.',400,token);
      if (newPassword!==form.get('confirm_password')) return render('Wpisane nowe hasła różnią się.',400,token);
    }
    if (path==='/reset-password') {
      if (validResetToken(token)&&!identity.allowAttempt('reset:'+token)) return render('Zbyt wiele prób. Spróbuj później.',429,token);
      if (sharedResetToken.test(token)) {
        const result=await accountsPost('/api/auth/password-reset/confirm',{
          token:token.slice(7),password:newPassword,bieg_wyzej:true
        });
        if (result.ok) return changed();
        if (result.status>=500) return render('Reset hasła administratora jest chwilowo niedostępny.',503,token);
        return render('Link do resetu jest nieprawidłowy, wygasł lub został już użyty.',400);
      }
      if (!localResetToken.test(token)||!await identity.resetPassword(token,newPassword))
        return render('Link do resetu jest nieprawidłowy, wygasł lub został już użyty.',400,token);
      return changed();
    }
    if (!validEmail) return render('Sprawdź adres e-mail.',400);
    if (path==='/forgot-password') {
      if (email===sharedAdmin) {
        const result=await accountsPost('/api/auth/password-reset/request',{email,bieg_wyzej:true});
        if (!result.ok) return render('Reset przez e-mail jest chwilowo niedostępny.',503);
      } else {
        if (!smtpReady) return render('Reset przez e-mail jest chwilowo niedostępny.',503);
        if (activeMailJobs<4&&identity.allowAttempt('forgot:'+email)) {
          const reset=identity.issueReset(email);
          if (reset) sendReset(email,reset);
        }
      }
      return render('Jeśli konto jest aktywne, otrzymasz e-mail z linkiem do ustawienia nowego hasła.',202);
    }
    if (!password||password.length>512) return render('Sprawdź e-mail i hasło.',401);
    if (!identity.allowAttempt(email)) return render('Zbyt wiele prób. Spróbuj później.',429);
    if (email!==sharedAdmin) {
      if (path==='/change-password') {
        return await identity.changePassword(email,password,newPassword)
          ?changed():render('Sprawdź e-mail i obecne hasło.',401);
      }
      const session=await identity.authenticate(email,password,form.get('remember')==='1');
      if (!session) return render('Sprawdź e-mail i hasło.',401);
      return redirect('/daily.html',{'Set-Cookie':sessionCookie(session.token,session.maxAge)});
    }
    const result=await accountsPost('/api/auth/login',{email,password});
    if (result.status===429) return render('Zbyt wiele prób. Spróbuj później.',429);
    if (result.status>=500) return render('Usługa konta administratora jest chwilowo niedostępna.',503);
    if (!result.ok) return render('Sprawdź e-mail i hasło.',401);
    const {token:session}=await result.json();
    if (typeof session!=='string'||!/^[\w.-]+$/.test(session)||!await adminAccount(session))
      return render('Sprawdź e-mail i hasło.',401);
    if (path==='/change-password') {
      const change=await accountsPost('/api/auth/change-password',{current_password:password,new_password:newPassword,bieg_wyzej:true},session);
      return change.ok?changed():render('Zmiana hasła administratora jest chwilowo niedostępna.',503);
    }
    return redirect('/daily.html',{'Set-Cookie':cookie+'=shared-'+session+cookieOptions+'; Max-Age=28800'});
  }
  if(path==='/logout' && request.method==='POST' && request.headers.get('Origin')===origin) {
    if (localToken) identity.logout(localToken);
    return redirect('/login',{'Set-Cookie':cookie+'='+cookieOptions+'; Max-Age=0'});
  }
  const account=await sessionAccount();
  if (!account?.email || !account?.id) {
    if(path.startsWith('/api/')) return Response.json({error:'Zaloguj się ponownie.'},{status:401,headers});
    return redirect('/login');
  }
  const forwarded=new Headers(request.headers);
  forwarded.set('oai-authenticated-user-email',account.email);
  forwarded.set('oai-authenticated-user-id',String(account.id));
  forwarded.set('x-lejek-verified-admin',account.role==='admin'?'1':'0');
  const response=await worker.fetch(new Request(request,{headers:forwarded}),{DB,GIPHY_API_KEY,assist,reportAssist,transcribe,foxSpeech,webAssist,moderate,extractLessonText,passwordStatements:identity.passwordStatements,inviteReady,sendInvitation,sharedAdmin});
  const url=new URL(request.url);
  if (response.ok&&request.method==='GET'&&['/api/management-reports','/api/daily-briefing'].includes(path)&&url.searchParams.get('format')==='pdf') {
    return downloadReportPdf(response,url);
  }
  return response.ok ? renewSession(response) : response;
}
let deliveringCommunicationMail=false;
async function deliverCommunicationMail() {
  if (!smtpReady||deliveringCommunicationMail||activeMailJobs>=4) return;
  deliveringCommunicationMail=true;
  try {
    const jobs=database.prepare(`SELECT o.message,o.recipient,o.attempts,t.title,m.message AS text,
      COALESCE(a.name,'Bieg Wyżej') AS author,
      EXISTS(SELECT 1 FROM archived_users x WHERE x.email=o.recipient) AS archived
      FROM communication_mail_outbox o JOIN communication_messages m ON m.id=o.message
      JOIN communication_threads t ON t.id=m.thread LEFT JOIN accounts a ON a.email=m.author
      WHERE o.attempts<5 AND o.next_attempt<=? ORDER BY o.next_attempt,o.message LIMIT ?`)
      .all(Date.now(),Math.min(3,4-activeMailJobs));
    await Promise.all(jobs.map(async job=>{
      const remove=()=>database.prepare('DELETE FROM communication_mail_outbox WHERE message=? AND recipient=?')
        .run(job.message,job.recipient);
      const now=Date.now();
      const claim=database.prepare('UPDATE communication_mail_outbox SET next_attempt=? WHERE message=? AND recipient=? AND next_attempt<=?')
        .run(now+60_000,job.message,job.recipient,now);
      if (!claim.changes) return;
      if (job.archived) return remove();
      activeMailJobs++;
      try {
        await new Promise((resolve,reject)=>{
          const mail=spawn('python3',['scripts/reset-mail.py','--communication'],{stdio:['pipe','ignore','inherit'],timeout:15000});
          mail.stdin.on('error',reject);
          mail.on('error',reject);
          mail.on('close',code=>code===0?resolve():reject(new Error('SMTP failed')));
          mail.stdin.end(JSON.stringify([job.recipient,job.author,job.title,job.text]));
        });
      } catch {
        const attempts=job.attempts+1;
        database.prepare('UPDATE communication_mail_outbox SET attempts=?,next_attempt=? WHERE message=? AND recipient=?')
          .run(attempts,Date.now()+60_000*2**job.attempts,job.message,job.recipient);
        console.warn('Bieg Wyżej: kopia wiadomości e-mail nie została dostarczona',{message:job.message,attempts});
        return;
      } finally {
        activeMailJobs--;
      }
      remove();
    }));
  } catch {
    console.error('Bieg Wyżej: błąd kolejki kopii wiadomości e-mail');
  } finally {
    deliveringCommunicationMail=false;
  }
}
setInterval(deliverCommunicationMail,5000).unref();

let generatingReports=false;
let generatedReportDay;
async function generateReports() {
  if (generatingReports||generatedReportDay===worker.reportClock().day) return;
  generatingReports=true;
  try { generatedReportDay=await worker.generateDailyReports(DB); }
  catch (error) { console.error('Raporty dzienne:',error.message); }
  finally { generatingReports=false; }
}
setInterval(generateReports,15000).unref();
void generateReports();

createServer(async (req,res)=>{
  try {
    const chunks=[];
    let bytes=0;
    const host=req.headers.host;
    const origin=allowedHosts.has(host)?'https://'+host:previewOrigin;
    const pathname=new URL(req.url,origin).pathname;
    const maxBytes=req.method!=='POST'?65_536:pathname==='/api/lesson-import'?21_000_000:pathname==='/api/salon-life'?260_000:pathname==='/api/assistant'?1_410_000:65_536;
    for await(const chunk of req) {
      bytes+=chunk.length;
      if(bytes>maxBytes){res.writeHead(413);res.end();return;}
      chunks.push(chunk);
    }
    const request=new Request(origin+req.url,{method:req.method,headers:req.headers,
      body:chunks.length && !['GET','HEAD'].includes(req.method)?Buffer.concat(chunks):undefined});
    const response=await handle(request);
    const responseHeaders=Object.fromEntries(response.headers);
    if (response.headers.has('Set-Cookie')) responseHeaders['set-cookie']=response.headers.getSetCookie();
    res.writeHead(response.status,responseHeaders);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(503,headers);
    res.end('Usługa chwilowo niedostępna');
  }
}).listen(Number(process.env.PORT??8075),'0.0.0.0');

if (webAssist) {
  database.exec(`UPDATE social_lead_scans SET next_at=0 WHERE brand IN
    (SELECT brand FROM social_lead_scan_progress WHERE state='running');
    DELETE FROM social_lead_scan_progress WHERE state='running';`);
  database.prepare(`UPDATE social_lead_scans
    SET next_at=min(next_at,coalesce(unixepoch(checked_at)*1000,?)+3600000)`).run(Date.now());
  let scanning = false;
  setInterval(async () => {
    if (scanning) return;
    scanning = true;
    try { await scanSocialLeads(database,webAssist); }
    catch (error) { console.error('Social lead search:',error.message); }
    finally { scanning = false; }
  },10000).unref();
}

let fleetScanning = false;
async function scanFleet() {
  if (fleetScanning) return;
  fleetScanning = true;
  try { await refreshFleetLeads(database); }
  catch (error) { console.error('Fleet lead search:',error.message); }
  finally { fleetScanning = false; }
}
setTimeout(scanFleet,10000).unref();
setInterval(scanFleet,3600000).unref();
