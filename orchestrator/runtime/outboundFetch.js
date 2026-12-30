'use strict';

let custom = null;

function setOutboundFetch(fn) {
  custom = typeof fn === 'function' ? fn : null;
}

function outboundFetch(url, init) {
  const fn = custom || globalThis.fetch.bind(globalThis);
  return fn(url, init);
}

module.exports = { setOutboundFetch, outboundFetch };
