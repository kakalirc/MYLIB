/* Central Supabase connection settings for the MY LIB application. */
(function (window, document) {
  'use strict';
  var config = Object.freeze({
    url: 'https://kqkojscbaycolaioyarh.supabase.co',
    publishableKey: 'sb_publishable_q0TO3XyUaWHqrKSwpcm4Pw_q_sj-Hmq',
    functionsUrl: function (name) {
      if (!/^[a-z0-9-]+$/.test(String(name || ''))) throw new Error('Invalid Supabase Edge Function name.');
      return this.url + '/functions/v1/' + name;
    },
    rpcUrl: function (name) {
      if (!/^[a-z0-9_]+$/.test(String(name || ''))) throw new Error('Invalid Supabase RPC function name.');
      return this.url + '/rest/v1/rpc/' + name;
    },
    createClient: function (options) {
      if (!window.supabase || typeof window.supabase.createClient !== 'function') {
        throw new Error('The Supabase browser client library has not loaded.');
      }
      return window.supabase.createClient(this.url, this.publishableKey, options);
    }
  });
  window.LIB_SUPABASE_CONFIG = config;
  if (document && document.head && !document.querySelector('link[data-lib-supabase-preconnect]')) {
    var link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = config.url;
    link.crossOrigin = 'anonymous';
    link.setAttribute('data-lib-supabase-preconnect', 'true');
    document.head.appendChild(link);
  }
})(window, document);
