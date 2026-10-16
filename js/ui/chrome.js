/*
 * Page chrome shared by all pages: language, theme, presenter mode, wide side
 * panel, share link, toast, version, and a small localStorage wrapper.
 */
(function (RDT) {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var i18n = RDT.i18n;

  var store = {
    get: function (k) { try { return localStorage.getItem('rdt.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('rdt.' + k, v); } catch (e) { /* private mode */ } }
  };

  var THEMES = ['auto', 'light', 'dark'];
  var THEME_ICON = { auto: '◐', light: '☀', dark: '☾' };
  var opts = {};

  function setTheme(th) {
    if (th === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', th);
    $('btn-theme').textContent = THEME_ICON[th];
    $('btn-theme').dataset.theme = th;
    store.set('theme', th);
    changed();
  }

  function changed() { if (opts.onChange) opts.onChange(); }

  function toast(msg) {
    var tEl = $('toast');
    tEl.textContent = msg;
    tEl.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { tEl.hidden = true; }, 1800);
  }

  /** Static texts marked with data-i18n / data-i18n-title. */
  function applyStatic() {
    document.documentElement.lang = i18n.lang;
    document.querySelectorAll('[data-i18n]').forEach(function (n) { n.textContent = i18n.t(n.dataset.i18n); });
    document.querySelectorAll('[data-i18n-title]').forEach(function (n) {
      n.title = i18n.t(n.dataset.i18nTitle);
      n.setAttribute('aria-label', n.title);
    });
    $('btn-lang').textContent = i18n.t('ui.lang');
  }

  /** opts: { onLang(), onChange(), beforeShare() } */
  function init(o) {
    opts = o || {};
    var lang = store.get('lang') || ((navigator.language || '').toLowerCase().indexOf('de') === 0 ? 'de' : 'en');
    i18n.lang = lang === 'de' ? 'de' : 'en';
    setTheme(store.get('theme') || 'auto');
    if (store.get('presenter')) {
      document.body.classList.add('presenter');
      $('btn-presenter').classList.add('on');
    }
    var layout = document.querySelector('.layout');
    if (store.get('wide') && $('btn-wide')) {
      layout.classList.add('wide');
      $('btn-wide').classList.add('on');
    }
    if ($('version')) $('version').textContent = RDT.version;

    $('btn-lang').addEventListener('click', function () {
      i18n.lang = i18n.lang === 'en' ? 'de' : 'en';
      store.set('lang', i18n.lang);
      applyStatic();
      if (opts.onLang) opts.onLang();
    });
    $('btn-theme').addEventListener('click', function () {
      var cur = $('btn-theme').dataset.theme || 'auto';
      setTheme(THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length]);
    });
    $('btn-presenter').addEventListener('click', function () {
      var on = !document.body.classList.contains('presenter');
      document.body.classList.toggle('presenter', on);
      $('btn-presenter').classList.toggle('on', on);
      store.set('presenter', on ? '1' : '');
      changed();
    });
    $('btn-share').addEventListener('click', function () {
      if (opts.beforeShare) opts.beforeShare();
      var done = function () { toast(i18n.t('ui.copied')); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(location.href).then(done, done);
      else done();
    });
    if ($('btn-wide')) {
      $('btn-wide').addEventListener('click', function () {
        var on = !layout.classList.contains('wide');
        layout.classList.toggle('wide', on);
        $('btn-wide').classList.toggle('on', on);
        store.set('wide', on ? '1' : '');
        changed();
      });
    }
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', changed);
    applyStatic();
  }

  RDT.chrome = { store: store, toast: toast, init: init, applyStatic: applyStatic };
})(globalThis.RDT = globalThis.RDT || {});
