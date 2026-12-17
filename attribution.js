// Capture one campaign at a time. Never persist an applicant's form fields or full URL.
(function (root) {
  'use strict';
  var storageKey = 'pra:transport:campaign:v1';
  var lifetime = 90 * 86400000;
  var keys = ['gclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium', 'utm_campaign',
    'utm_content', 'utm_term', 'utm_id', 'campaignid', 'adgroupid', 'adgroup',
    'keyword', 'matchtype', 'creative', 'device'];
  var routes = ['/trucking', '/new-authority-trucking-insurance', '/trucking-quote',
    '/nemt-insurance', '/georgia-motor-carrier-insurance', '/georgia-bobtail-non-trucking-liability'];

  function extract(input) {
    var out = new URLSearchParams();
    keys.forEach(function (key) {
      var value = input.get(key);
      if (value && value.length <= 512 && !/[@<>\x00-\x1f]/.test(value)) out.set(key, value);
    });
    return out;
  }

  var current = extract(new URLSearchParams(root.location.search));
  var selected = current;
  var disabled = root.navigator.globalPrivacyControl === true;
  try {
    if (disabled) {
      root.localStorage.removeItem(storageKey);
    } else if (current.toString()) {
      // New campaign signals replace the entire previous touch, including any old click ID.
      var previous = root.localStorage.getItem(storageKey);
      var next = { query: current.toString(), expires: Date.now() + lifetime };
      try {
        var prior = JSON.parse(previous);
        if (prior && prior.query === next.query && prior.expires > Date.now()) next.expires = prior.expires;
      } catch (_) { /* Overwrite a malformed record. */ }
      root.localStorage.setItem(storageKey, JSON.stringify(next));
    } else {
      var saved = JSON.parse(root.localStorage.getItem(storageKey));
      if (saved && saved.expires > Date.now() && typeof saved.query === 'string') {
        selected = extract(new URLSearchParams(saved.query));
      } else if (saved) root.localStorage.removeItem(storageKey);
    }
  } catch (_) { /* A blocked storage API must not interrupt a quote. */ }
  if (disabled) selected = new URLSearchParams();

  function fields() {
    function get(key) { return selected.get(key) || ''; }
    return {
      gclid: get('gclid'), gbraid: get('gbraid'), wbraid: get('wbraid'),
      campaign: get('utm_campaign'), campaign_id: get('campaignid') || get('utm_id'),
      ad_group: get('adgroup') || get('utm_content'), ad_group_id: get('adgroupid'),
      keyword: get('keyword') || get('utm_term'), match_type: get('matchtype'),
      creative_id: get('creative'), device: get('device'),
      campaign_source: get('utm_source'), campaign_medium: get('utm_medium')
    };
  }
  root.PinnacleAttribution = { fields: fields };

  // Pass only current URL parameters to same-origin transport links.
  // Never put a previous visit's click identifier back in a new URL.
  if (disabled || !current.toString()) return;
  function decorate() {
    document.querySelectorAll('a[href]').forEach(function (link) {
      var url;
      try { url = new URL(link.href); } catch (_) { return; }
      if (url.origin !== root.location.origin || link.getAttribute('href').startsWith('#')) return;
      var path = url.pathname.replace(/\/$/, '').replace(/\.html$/, '');
      if (!routes.includes(path) || extract(url.searchParams).toString()) return;
      current.forEach(function (value, key) { url.searchParams.set(key, value); });
      link.href = url.href;
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorate);
  else decorate();
})(window);
