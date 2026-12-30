'use strict';

/**
 * Листы шкафа, сверенные с UI / catalog (2026-11-01).
 *
 * Контакт (UI ContactProfileView + crm.contacts.create/update):
 *   name, email, phone, telegram, website (crm_link), comment (crm_comment)
 *   create: нужен ≥1 из email|phone|telegram
 *   role в UI таблицы = платформенная роль (user|readonly|editor), не «клиент/партнёр»
 *   бизнес-метки ≈ системные теги (crm.tags.*)
 *
 * Объект↔контакт: владелец карточки = contact_id (user id).
 *   listing.create_draft: brief.title + brief.excerpt (+ description, features, benefit)
 *   store.create_draft: brief.title + store.price_units + store.pay_token_address (+ item_kind)
 *   card_kind: listing | store
 *
 * Источники: catalog.json, card_brief.schema.json, ContactProfileView.vue, useRoles.js
 */

const CONTACT_SCHEMA = {
  title: 'contact_form_ui_v1',
  source: 'UI ContactProfileView + crm.contacts.create/update',
  type: 'object',
  required: [],
  anyOfIdentity: ['email', 'phone', 'telegram'],
  properties: {
    name: { type: 'string', description: 'Имя (имя и фамилия)' },
    email: { type: 'string' },
    phone: { type: 'string' },
    telegram: { type: 'string' },
    website: { type: 'string', description: 'Сайт (website / crm_link)' },
    comment: { type: 'string', description: 'Комментарий (crm_comment)' },
    platform_role: {
      type: 'string',
      enum: ['user', 'readonly', 'editor'],
      description: 'Роль платформы в UI (не путать с бизнес-ролью клиента)',
    },
    system_tag_ids: {
      type: 'array',
      items: { type: 'integer' },
      description: 'Системные теги CRM (бизнес-метки)',
    },
  },
};

const OBJECT_SCHEMA = {
  title: 'object_card_linked_contact_v1',
  source: 'listing.create_draft / store.create_draft + owner=contact',
  type: 'object',
  required: ['title', 'contact_id', 'card_kind'],
  properties: {
    title: { type: 'string' },
    contact_id: {
      type: ['string', 'integer'],
      description: 'id контакта-владельца карточки',
    },
    card_kind: {
      type: 'string',
      enum: ['listing', 'store'],
      description: 'Объявление или магазин',
    },
    excerpt: {
      type: 'string',
      description: 'Краткий текст; обязателен для listing',
      requiredWhen: 'listing',
    },
    description: { type: 'string' },
    features: { type: 'string' },
    benefit: { type: 'string' },
    price_units: {
      type: 'string',
      description: 'Цена; обязательна для store',
      requiredWhen: 'store',
    },
    pay_token_address: {
      type: 'string',
      description: 'Адрес токена оплаты; обязателен для store',
      requiredWhen: 'store',
    },
    item_kind: {
      type: 'string',
      enum: ['product', 'service'],
      description: 'Товар или услуга (store)',
    },
  },
};

const PROCESS_REGULATION_V0 = {
  title: 'add_object_with_contact_v1',
  source: 'план харнеса: объект ↔ контакт + listing|store',
  steps: [
    'разведка_дыр',
    'найти_или_создать_контакт',
    'заполнить_поля_карточки_по_card_kind',
    'approve_редактора',
    'listing.create_draft_или_store.create_draft',
  ],
  doneCriterion:
    'карточка draft связана с contact_id; listing: title+excerpt; store: title+price_units+pay_token_address',
  allowedCardKinds: ['listing', 'store'],
};

function seedCabinet(cabinet) {
  cabinet.put({
    shelfId: 'contacts',
    pageId: 'form_schema',
    kind: 'schema',
    body: CONTACT_SCHEMA,
  });
  cabinet.put({
    shelfId: 'objects',
    pageId: 'form_schema',
    kind: 'schema',
    body: OBJECT_SCHEMA,
  });
  cabinet.put({
    shelfId: 'process',
    pageId: 'add_object_with_contact',
    kind: 'regulation',
    body: PROCESS_REGULATION_V0,
  });
  return cabinet;
}

module.exports = {
  CONTACT_SCHEMA,
  OBJECT_SCHEMA,
  PROCESS_REGULATION_V0,
  seedCabinet,
};
