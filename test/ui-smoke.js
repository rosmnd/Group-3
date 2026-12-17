// Real-browser smoke test (not part of `npm test`). Run: npm run test:ui
// Needs Chrome or Edge installed. Override with CHROME_PATH.
process.env.PGLITE_MEMORY = 'true';
process.env.BCRYPT_ROUNDS = '4';
process.env.PORT = '0';
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const CANDIDATES = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
const exe = CANDIDATES.find((p) => fs.existsSync(p));

const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('  ok  ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasText = (page, t, timeout = 10000) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout }, t);
const clickText = (page, sel, text) => page.evaluate((s, t) => {
  const el = [...document.querySelectorAll(s)].find((e) => e.textContent.trim().includes(t));
  if (!el) throw new Error(`no ${s} with "${t}"`);
  el.click();
}, sel, text);

(async () => {
  await require('../src/db/seed')();
  const server = await require('../server').start();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
  const problems = [];
  // Each role gets its own isolated cookie jar.
  const fresh = async (tag) => { const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser); const p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 800 }); watch(p, tag); return p; };
  const watch = (page, tag) => {
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/Failed to load resource/.test(m.text())) problems.push(`${tag}: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${tag} pageerror: ${e.message}`));
  };
  const login = async (page, id, pw) => {
    await page.goto(base + '/login');
    await page.type('#id', id); await page.type('#pw', pw); await page.click('#go');
  };
  try {
    // ---- Public landing and unified login ----
    const anon = await fresh('anon');
    await anon.goto(base + '/');
    await anon.waitForSelector('.hero');
    await anon.waitForFunction(() => [...document.querySelectorAll('.atlas-mark')].every((img) => img.complete && img.naturalWidth > 0));
    ok(await anon.$('#f') === null, 'public landing is separate from the sign-in form');
    ok(await anon.$eval('.site-header .atlas-mark', (img) => img.getAttribute('src') === '/assets/atlas-logo.png'), 'supplied globe logo is used in public branding');
    ok(await anon.$eval('.site-header .atlas-mark', (img) => getComputedStyle(img).filter.includes('invert(1)')), 'logo remains visible on the dark landing background');
    ok(await anon.$eval('#capabilities', (el) => el.innerText.includes('The ATLAS Examination Standard')), 'landing includes the examination standard');
    ok(await anon.$eval('#workflow', (el) => el.innerText.includes('How ATLAS Works')), 'landing workflow navigation target renders');
    ok(await anon.$eval('#privacy', (el) => el.innerText.includes('Evidence, not assumptions.')), 'landing privacy section renders');
    ok((await anon.$eval(':root', (el) => el.dataset.theme)) === 'dark', 'dark theme is the default');
    await anon.click('.theme-toggle');
    ok((await anon.$eval(':root', (el) => el.dataset.theme)) === 'light', 'landing theme control switches to light');
    ok((await anon.$eval('.site-header .atlas-mark', (img) => getComputedStyle(img).filter)) === 'none', 'logo uses its original dark artwork on light backgrounds');
    await anon.reload();
    ok((await anon.$eval(':root', (el) => el.dataset.theme)) === 'light', 'landing theme preference persists across reload');
    await anon.setViewport({ width: 390, height: 844 });
    ok(await anon.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'landing fits a 390px mobile viewport');
    await anon.click('.nav-sign-in');
    await anon.waitForSelector('#f');
    ok(anon.url().endsWith('/login'), 'landing sign-in link opens the unified login');
    ok(await anon.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'login fits a 390px mobile viewport');
    ok(await anon.evaluate(() => getComputedStyle(document.querySelector('#id')).backgroundColor === 'rgb(238, 241, 246)'), 'login fields use the selected light-theme surface');
    ok(await anon.evaluate(() => [...document.querySelectorAll('.icon-control, .theme-toggle, #passwordToggle, #forgotPassword, .remember-option, .sign-in-submit')].every((el) => el.getBoundingClientRect().height >= 44)), 'login controls meet the 44px touch-target minimum');
    await anon.click('#passwordToggle');
    ok((await anon.$eval('#pw', (el) => el.type)) === 'text', 'password visibility control reveals the password');
    await anon.click('#passwordToggle');
    ok((await anon.$eval('#pw', (el) => el.type)) === 'password', 'password visibility control hides the password');
    await anon.click('#forgotPassword');
    ok(await anon.$eval('#recoveryDialog', (el) => el.open), 'forgot-password control explains the available recovery path');
    await anon.click('.recovery-dialog button');
    ok(!(await anon.$eval('#recoveryDialog', (el) => el.open)), 'recovery dialog can be dismissed');
    await anon.goto(base + '/login.html');
    await anon.waitForSelector('#f');
    ok(anon.url().endsWith('/login'), 'legacy login.html route redirects to unified login');
    await anon.setViewport({ width: 1280, height: 800 });
    await anon.type('#id', '2024-0002');
    await anon.type('#pw', 'wrong-password');
    await anon.click('#remember');
    await anon.click('#go');
    await hasText(anon, 'Incorrect student ID or password');
    ok(await anon.evaluate(() => localStorage.getItem('atlas-login-id') === '2024-0002'), 'remember-me stores only the institutional identifier');
    ok(true, 'bad student login shows an error');

    // ---- Admin ----
    const admin = await fresh('admin');
    await login(admin, 'admin@atlas.test', 'Admin#12345');
    await admin.waitForSelector('.stat');
    ok(await admin.$('.quick-create') === null, 'quick-create menu is only shown to professors');
    ok(await admin.$eval('.cr-brand .cr-logo', (img) => img.tagName === 'IMG' && img.getAttribute('src') === '/assets/atlas-logo.png' && img.complete && img.naturalWidth > 0), 'admin header uses the system logo');
    ok((await admin.$$eval('.stat', (n) => n.length)) === 5, 'admin dashboard renders stats');
    await admin.setViewport({ width: 1280, height: 800 }); await admin.screenshot({ path: 'test/screens-admin-dashboard.png' });
    for (const [hash, text] of [['#/terms', 'Terms'], ['#/sections', 'IT107B'], ['#/students', 'Juan Dela Cruz'], ['#/users', 'Professors'], ['#/rules', 'Global security policy'], ['#/audit', 'System audit log']]) {
      await admin.evaluate((x) => { location.hash = x; }, hash);
      await hasText(admin, text);
      if (hash === '#/sections' || hash === '#/students') await admin.screenshot({ path: `test/screens-admin${hash.slice(1).replace('/', '-')}.png` });
      ok(true, `admin view ${hash}`);
    }

    // ---- Professor (Classroom-style teacher view) ----
    const prof = await fresh('prof');
    await login(prof, 'prof@atlas.test', 'Prof#123456');
    await prof.waitForSelector('.cls-card');
    await prof.click('.quick-create-trigger');
    await prof.waitForSelector('.quick-create-menu.open');
    ok((await prof.$$eval('.quick-create-item', (items) => items.map((item) => item.textContent.trim()).join(','))) === 'Create exam,Add course,Add section', 'professor quick-create menu shows the requested actions');
    for (const [action, title] of [['exam', 'Create Exam'], ['course', 'Add course'], ['section', 'Add section']]) {
      if (action !== 'exam') {
        await prof.click('.quick-create-trigger');
        await prof.waitForSelector('.quick-create-menu.open');
      }
      await sleep(300);
      await prof.click(`.quick-create-item[data-action="${action}"]`);
      await prof.waitForFunction((text) => [...document.querySelectorAll('.overlay h2')].some((heading) => heading.textContent === text), { timeout: 10000 }, title);
      await clickText(prof, '.modal-actions button', 'Cancel');
      await prof.waitForSelector('.overlay', { hidden: true });
    }
    ok(await prof.$eval('.cr-brand .cr-logo', (img) => img.tagName === 'IMG' && img.getAttribute('src') === '/assets/atlas-logo.png' && img.complete && img.naturalWidth > 0), 'professor header uses the system logo');
    const pcard = await prof.$eval('.cls-card', (e) => e.innerText);
    ok(/Information Assurance/.test(pcard) && /IT108A/.test(pcard) && /5 students/.test(pcard), 'professor home is a grid of class cards with the class code');
    ok((await prof.$$eval('.cr-side .navclass', (n) => n.length)) === 1, 'sidebar lists the taught class');
    await prof.screenshot({ path: 'test/screens-prof-home.png' });
    await prof.evaluate(() => { location.hash = '#/c/1'; });
    await prof.waitForSelector('.banner');
    ok((await prof.$$eval('.cr-tab', (n) => n.map((x) => x.textContent))).join() === 'Stream,Classwork,People', 'class page has Stream / Classwork / People tabs');
    await hasText(prof, 'Create a new exam for your class');
    await hasText(prof, 'You posted a new exam: IT 108 Quiz 1');
    await hasText(prof, 'IT108A');
    ok(true, 'stream shows class code card, upcoming and the posted-exam feed');
    await prof.screenshot({ path: 'test/screens-prof-stream.png' });
    await clickText(prof, '.cr-tab', 'Classwork');
    await hasText(prof, 'Quizzes'); await hasText(prof, 'submitted');
    await hasText(prof, 'Create');
    await prof.screenshot({ path: 'test/screens-prof-classwork.png' });
    ok(true, 'classwork lists exams by topic with submission counts');
    await clickText(prof, '.cr-tab', 'People');
    await hasText(prof, 'Teachers'); await hasText(prof, 'Juan Dela Cruz');
    ok(true, 'people tab lists teacher and students');
    await prof.evaluate(() => { location.hash = '#/c/1/classwork'; });
    await prof.waitForSelector('.work-row');
    await clickText(prof, '.work-row', 'IT 108 Quiz 1');
    await hasText(prof, 'Exam status'); await hasText(prof, 'Open live monitor'); await hasText(prof, 'Do not leave fullscreen');
    await prof.screenshot({ path: 'test/screens-prof-exam.png' });
    ok(true, 'exam page shows status counts and actions');
    await prof.evaluate(() => { location.hash = '#/exam/new/1'; });
    await hasText(prof, 'Anti-cheating');
    ok(await prof.$eval('select', (s) => s.options[s.selectedIndex].text.includes('IT 108')), 'new exam from a class presets that class');
    await prof.screenshot({ path: 'test/screens-prof-editor.png' });
    await prof.evaluate(() => { location.hash = '#/calendar'; });
    await prof.waitForSelector('.cal');
    await prof.evaluate(() => { location.hash = '#/exams'; });
    await hasText(prof, 'All exams'.slice(0, 0) + 'IT 108 Midterm');
    await prof.evaluate(() => { location.hash = '#/live/1'; });
    await hasText(prof, 'Maria Santos');
    ok(true, 'live monitor shows roster');

    // ---- Student: Classroom dashboard ----
    const stu = await fresh('student');
    await stu.setViewport({ width: 1280, height: 800 });
    await login(stu, '2024-0002', 'Student#123');
    await stu.waitForSelector('.cls-card');
    ok(await stu.$('.quick-create') === null, 'quick-create menu is not shown to students');
    ok(await stu.$eval('.cr-brand .cr-logo', (img) => img.tagName === 'IMG' && img.getAttribute('src') === '/assets/atlas-logo.png' && img.complete && img.naturalWidth > 0), 'student header uses the system logo');
    ok(stu.url().endsWith('/classroom.html'), 'login redirects straight to the student dashboard');
    ok((await stu.$$eval('.cls-card', (n) => n.length)) === 1, 'one enrolled class card on the grid');
    const card = await stu.$eval('.cls-card', (e) => e.innerText);
    ok(/Information Assurance/.test(card) && /BSIT 3D/.test(card) && /Ada Reyes/.test(card), 'card shows course, section and professor');
    ok((await stu.$$eval('.cls-card .cls-foot > button', (n) => n.length)) === 3, 'card has quick-action icons');
    ok((await stu.$$eval('.cr-side .navclass', (n) => n.length)) === 1, 'sidebar lists the enrolled class');
    ok(await stu.$('.cr-top button[title="Join class"]') !== null, '+ button is in the top bar');
    await stu.screenshot({ path: 'test/screens-home.png' });

    // ---- Join a class with the + button ----
    await stu.click('.cr-top button[title="Join class"]');
    await stu.waitForSelector('.modal input');
    await stu.type('.modal input', 'BADCODE');
    await clickText(stu, '.modal-actions button', 'Join');
    await hasText(stu, 'Class not found');
    ok(true, 'invalid class code rejected');
    await stu.$eval('.modal input', (e) => { e.value = ''; }); await stu.type('.modal input', 'it107b');
    await clickText(stu, '.modal-actions button', 'Join');
    await stu.waitForFunction(() => document.querySelectorAll('.cls-card').length === 2, { timeout: 8000 }).catch(async (e) => { console.log('DEBUG', await stu.evaluate(() => document.body.innerText.slice(0, 600))); throw e; });
    ok((await stu.$$eval('.cr-side .navclass', (n) => n.length)) === 2, 'joined class appears in grid and sidebar immediately');

    // ---- Class page ----
    await stu.evaluate(() => { location.hash = '#/c/1'; });
    await stu.waitForSelector('.banner');
    const tabs = await stu.$$eval('.cr-tab', (n) => n.map((x) => x.textContent));
    ok(tabs.join() === 'Stream,Classwork,People', 'tabs: ' + tabs.join('/'));
    await hasText(stu, 'Upcoming');
    await hasText(stu, 'Prof. Ada Reyes posted a new exam: IT 108 Quiz 1');
    ok(true, 'stream shows professor post feed and Upcoming card');
    await stu.screenshot({ path: 'test/screens-stream.png' });
    await clickText(stu, '.cr-tab', 'Classwork');
    await hasText(stu, 'Quizzes'); await hasText(stu, 'Midterm');
    ok(true, 'classwork groups exams by topic');
    await clickText(stu, '.cr-tab', 'People');
    await hasText(stu, 'Teachers'); await hasText(stu, 'Juan Dela Cruz');
    ok(true, 'people tab lists teacher and classmates');
    await stu.evaluate(() => { location.hash = '#/calendar'; });
    await stu.waitForSelector('.cal');
    await stu.evaluate(() => { location.hash = '#/todo'; });
    await hasText(stu, 'Assigned (');
    ok(true, 'calendar and to-do render');

    // ---- Exam details and taking the exam ----
    await stu.evaluate(() => { location.hash = '#/c/1/classwork'; });
    await hasText(stu, 'IT 108 Quiz 1');
    await clickText(stu, '.work-row', 'IT 108 Quiz 1');
    await hasText(stu, 'Do not leave fullscreen');
    await hasText(stu, 'Deadline');
    ok(true, 'exam details show deadline and instructions');
    await stu.evaluate(() => localStorage.setItem('atlas-theme', 'light'));
    await clickText(stu, '.work-card button', 'Start exam');
    await stu.waitForFunction(() => location.pathname === '/exam.html');
    await hasText(stu, 'Exam rules');
    await stu.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Begin exam')).click(); });
    await stu.waitForSelector('.qtext');
    ok(await stu.$eval('.exam-brand-mark', (img) => img.getAttribute('src') === '/assets/atlas-logo.png' && img.complete && img.naturalWidth > 0), 'secure exam header uses the supplied globe logo');
    ok((await stu.$$eval('.exam-question-number', (n) => n.length)) === 10, 'exam has a numbered question navigator');
    ok((await stu.$eval('#sus', (el) => el.textContent)).includes('tab switches'), 'monitoring status remains visible');
    await sleep(6500);
    await stu.screenshot({ path: 'test/screens-exam.png' });
    await stu.click('.exam-review-button');
    ok(await stu.$eval('.exam-review-button', (b) => b.getAttribute('aria-pressed') === 'true'), 'current question can be marked for review');
    await stu.click('.exam-question-number:nth-child(2)');
    await hasText(stu, 'Question 02');
    await stu.click('.exam-question-number:nth-child(1)');
    ok((await stu.$eval('.exam-review-button', (b) => b.textContent)).includes('Remove review mark'), 'review mark persists while navigating');
    ok((await stu.$eval(':root', (el) => el.dataset.theme)) === 'light', 'exam respects the selected light palette');
    await stu.click('.theme-toggle');
    ok((await stu.$eval(':root', (el) => el.dataset.theme)) === 'dark', 'exam theme switch changes to dark palette');
    await stu.click('.theme-toggle');
    ok((await stu.$eval(':root', (el) => el.dataset.theme)) === 'light', 'exam theme switch returns to light palette');
    ok(true, 'exam started');
    await stu.evaluate(() => document.querySelectorAll('.lock-overlay').forEach((e) => e.remove())); // headless cannot enter fullscreen
    ok(!(await stu.evaluate(() => document.documentElement.outerHTML.includes('"answer"'))), 'no answer key in DOM');
    await stu.click('.opt input').catch(() => {});
    await sleep(300);
    await stu.keyboard.down('Control'); await stu.keyboard.press('KeyC'); await stu.keyboard.up('Control');
    await stu.waitForSelector('.warnbar:not(.hidden)');
    ok(/Copying/.test(await stu.$eval('.warnbar', (e) => e.textContent)), 'copy attempt warned');

    await prof.bringToFront();
    await prof.waitForFunction(() => document.body.innerText.toLowerCase().includes('copy'), { timeout: 8000 });
    await prof.screenshot({ path: 'test/screens-prof-live.png' });
    ok(true, 'professor live ticker received the copy event over WebSocket');

    await stu.bringToFront();
    await stu.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent === 'Submit Examination').click(); });
    await stu.waitForSelector('.modal .danger');
    await stu.click('.modal .danger');
    await hasText(stu, 'Exam submitted');
    await stu.click('a.btn');
    await stu.waitForSelector('.cls-card');
    ok(true, 'submit flow and "Back to Classroom" returns to the dashboard');
    await stu.evaluate(() => { location.hash = '#/c/1/classwork'; });
    await hasText(stu, 'Submitted');
    ok(true, 'classwork shows Submitted status');
  } finally {
    await browser.close(); server.close();
  }
  console.log(problems.length ? `\nConsole/CSP problems:\n${problems.join('\n')}` : '\nNo console or CSP errors.');
  process.exit(problems.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
