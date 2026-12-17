import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import handler from '../netlify/functions/quote-submit.mjs';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const script = read('attribution.js');
const base = 'https://pinnacleriskad.com/';
const params = 'gclid=abc&campaignid=12&adgroupid=34&utm_source=google&utm_medium=cpc&utm_campaign=trucks&utm_term=box+truck&utm_content=vehicles&creative=17&device=m&matchtype=p';
function page(file, query = '') {
  const w = new JSDOM(read(file + '.html'), { url: base + file + query, runScripts: 'outside-only' }).window;
  w.fetch = () => { throw new Error('No live requests'); };
  return w;
}

for (const file of ['trucking', 'new-authority-trucking-insurance', 'trucking-insurance-renewal', 'index']) {
  test(file + ' forwards only campaign parameters on transport links', () => {
    const w = page(file, '?' + params + '&email=private&view_submission=hidden');
    try {
      const doc = w.document;
      const other = doc.createElement('a');
      other.href = 'https://other.example/trucking-quote';
      doc.body.appendChild(other);
      w.eval(script);
      doc.dispatchEvent(new w.Event('DOMContentLoaded'));
      const links = [...doc.links].filter(a => a.origin === w.location.origin && a.pathname === '/trucking-quote');
      assert.ok(links.length > 0);
      for (const a of links) {
        const q = new URL(a.href).searchParams;
        for (const [k,v] of new URLSearchParams(params)) assert.equal(q.get(k),v);
        if (file !== 'index') assert.equal(q.get('entry_page'),file);
        assert.ok(!q.has('email') && !q.has('view_submission'));
      }
      assert.equal(other.search, '');
      assert.doesNotMatch(JSON.stringify(w.localStorage), /private|hidden/);
    } finally { w.close(); }
  });
}

test('all transport destinations have one Ads bootstrap and the shared helper', () => {
  for (const file of ['trucking','new-authority-trucking-insurance','trucking-insurance-renewal','trucking-quote','nemt-insurance',
    'georgia-motor-carrier-insurance','georgia-bobtail-non-trucking-liability','index']) {
    const html = read(file + '.html');
    assert.equal(html.split('gtag/js?id=AW-18335963415').length, 2, file);
    assert.equal(html.split('src="/attribution.js"').length, 2, file);
  }
});

test('latest tagged visit wins, stored click expires and unavailable storage is safe', () => {
  const w = page('trucking','?gbraid=first&keyword=semi');
  try {
    w.eval(script);
    w.history.replaceState(null,'','/nemt-insurance');
    w.eval(script);
    assert.equal(w.PinnacleAttribution.fields().gbraid, 'first');
    w.history.replaceState(null,'','/trucking?wbraid=second');
    w.eval(script);
    assert.equal(w.PinnacleAttribution.fields().gbraid, '');
    assert.equal(w.PinnacleAttribution.fields().keyword, '');
    assert.equal(w.PinnacleAttribution.fields().wbraid, 'second');
    w.Date.now = () => Date.now() + 91 * 86400000;
    w.history.replaceState(null,'','/trucking-quote');
    w.eval(script);
    assert.equal(w.PinnacleAttribution.fields().wbraid,'');
    Object.defineProperty(w, 'localStorage', { get() { throw new Error('disabled'); } });
    w.history.replaceState(null,'','/trucking-quote?gclid=direct');
    w.eval(script);
    assert.equal(w.PinnacleAttribution.fields().gclid, 'direct');
  } finally { w.close(); }
});

for (const entry of ['trucking','trucking-insurance-renewal']) test(entry + ' full and partial applications reach the simulated CRM with the same metadata and only one conversion', async () => {
  const w = page('trucking-quote','?' + params + '&entry_page=' + entry);
  const before = process.env.GHL_TRUCKING_WEBHOOK_URL;
  const original = globalThis.fetch;
  const sent = [], events = [];
  try {
    process.env.GHL_TRUCKING_WEBHOOK_URL = 'https://example.invalid/qa';
    globalThis.fetch = async (url, options) => {
      assert.equal(String(url), 'https://example.invalid/qa');
      sent.push(JSON.parse(options.body));
      return new Response('{}', { status: 200 });
    };
    w.fetch = async (url,opts) => handler(new Request(url, {
      ...opts, signal: undefined, headers: { 'Content-Type':'application/json', Origin: w.location.origin }
    }));
    w.scrollTo = () => {};
    w.HTMLElement.prototype.scrollIntoView = () => {};
    w.gtag = (...args) => events.push(args);
    w.emailjs = { send: async () => ({status:200}) };
    w.eval(script);
    w.eval(read('quote-submission.js'));
    w.eval([...w.document.scripts].find(s => s.textContent.includes('var quoteSession =')).textContent);
    const form = w.document.querySelector('#truckingQuoteForm');
    for (const el of form.querySelectorAll('[required]')) {
      if (el.tagName === 'SELECT') el.value = [...el.options].find(o => o.value)?.value || '';
      else el.value = el.type === 'email' ? 'test@example.invalid' : el.type === 'tel' ? '2025550196' : el.type === 'date' ? '1990-01-01' : 'TEST ONLY';
    }
    form.elements.phone.value = '2025550196';
    form.elements.email.value = 'test@example.invalid';
    w.sessionStorage.setItem('pra_quote:trucking-quote:started_at_ms', String(Date.now()-10000));
    w.quoteSession = w.PinnacleQuote.createSession({ formKey:'trucking-quote', lineOfBusiness:'trucking' });
    await w.captureLead();
    assert.equal(sent.length,1);
    assert.equal(events.length,0);
    const submit = () => form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    submit();
    submit();
    await new Promise(resolve => setTimeout(resolve,150));
    assert.equal(sent.length,2);
    assert.deepEqual(sent.map(r=>r.submission_state),['partial','complete']);
    for (const row of sent) {
      assert.equal(row.submission_id,sent[0].submission_id);
      assert.equal(row.gclid,'abc');
      assert.equal(row.campaign_id,'12');
      assert.equal(row.ad_group_id,'34');
      assert.equal(row.campaign,'trucks');
      assert.equal(row.source_page,'/' + entry);
      assert.equal(row.keyword,'box truck');
      assert.equal(row.source,'google-ads');
    }
    assert.equal(events.length,1);
    assert.equal(events[0][2].transaction_id,sent[1].submission_id);
  } finally {
    globalThis.fetch=original;
    if (before===undefined) delete process.env.GHL_TRUCKING_WEBHOOK_URL;
    else process.env.GHL_TRUCKING_WEBHOOK_URL=before;
    w.close();
  }
});

test('explicit traffic source replaces a previous click and GPC prevents storing identifiers', () => {
  const w = page('index', '?gclid=old');
  try {
    w.eval(script);
    w.history.replaceState(null,'','/nemt-insurance?utm_source=newsletter&utm_medium=email');
    w.eval(script);
    assert.equal(w.PinnacleAttribution.fields().gclid, '');
    assert.equal(w.PinnacleAttribution.fields().campaign_source, 'newsletter');
    Object.defineProperty(w.navigator, 'globalPrivacyControl', {value:true});
    w.history.replaceState(null,'','/trucking?gclid=ignored');
    w.eval(script);
    assert.equal(w.PinnacleAttribution.fields().gclid, '');
    assert.equal(w.localStorage.getItem('pra:transport:campaign:v1'),null);
  } finally { w.close(); }
});
