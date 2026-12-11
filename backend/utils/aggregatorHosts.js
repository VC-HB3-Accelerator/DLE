/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 *
 * Deny-list хостов-агрегаторов (реестры, карты, банки-каталоги).
 * Не предлагать как website контакта; не crawl'ить как «сайт компании».
 */

'use strict';

/** Подстроки hostname (с границами через regex). */
const AGGREGATOR_LABELS = [
  'rusprofile',
  'list-org',
  'listorg',
  'saby',
  'sbis',
  'spark-interfax',
  'checko',
  'zachestnyibiznes',
  'audit-it',
  'kontur',
  'focus.kontur',
  '2gis',
  'yandex',
  'google',
  'tbank',
  'tinkoff',
  'wikipedia',
  'companies.rbc',
  'egrul',
  'ofdata',
  'contractor',
  'synapsenet',
  'find-org',
  'findorg',
  'companyinform',
  'companium',
];

const AGGREGATOR_HOST_RE = new RegExp(
  `(^|\\.)(${AGGREGATOR_LABELS.map((s) => s.replace(/\./g, '\\.')).join('|')})(\\.|$)`,
  'i'
);

function hostOf(raw) {
  if (!raw) return '';
  let s = String(raw).trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    return new URL(s).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function isAggregatorHost(host) {
  return Boolean(host && AGGREGATOR_HOST_RE.test(String(host)));
}

function isAggregatorUrl(raw) {
  return isAggregatorHost(hostOf(raw));
}

module.exports = {
  AGGREGATOR_LABELS,
  AGGREGATOR_HOST_RE,
  hostOf,
  isAggregatorHost,
  isAggregatorUrl,
};
