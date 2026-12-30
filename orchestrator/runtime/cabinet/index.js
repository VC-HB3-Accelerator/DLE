'use strict';

const { createCabinet } = require('./cabinet');
const { createNotebook, restoreNotebook } = require('./notebook');
const { createLabStore, defaultLabRoot } = require('./labStore');
const fixtures = require('./fixtures/contact-object-v0');

module.exports = {
  createCabinet,
  createNotebook,
  restoreNotebook,
  createLabStore,
  defaultLabRoot,
  fixtures,
};
