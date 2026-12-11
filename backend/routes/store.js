/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

const express = require('express');
const router = express.Router();
const logger = require('../utils/logger');
const { requireAuth } = require('../middleware/auth');
const { requirePermission, getUserRole } = require('../middleware/permissions');
const { PERMISSIONS, hasPermission } = require('../shared/permissions');
const store = require('../services/storeService');
const storeV2 = require('../services/storeSectionsCheckout');
const storeReviews = require('../services/storeReviewsService');
const storeExternal = require('../services/storeExternalSourcesService');
const accessResolver = require('../services/accessResolverService');
const { errorStatus, publicErrorMessage } = require('../utils/publicError');

function sendError(res, error) {
  const status = errorStatus(error);
  if (status >= 500) logger.error('[store]', error);
  res.status(status).json({
    success: false,
    error: publicErrorMessage(error, 'Ошибка магазина', status),
    code: error.code || null,
  });
}

function sessionWallet(req) {
  const authType = String(req.session?.authType || '').toLowerCase();
  const address = req.session?.address || null;
  return { authType, address };
}

function actorId(req) {
  return String(req.session?.userId || req.session?.address || '');
}

async function canViewCrm(req) {
  const role = await getUserRole(req);
  return hasPermission(role, PERMISSIONS.VIEW_CRM) || hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS);
}

async function resolveStoreAccess(req) {
  const viewerId = actorId(req);
  return {
    viewerId,
    access: await accessResolver.resolveAccess(viewerId),
  };
}

function isStoreOwner(req, resource) {
  const viewerId = actorId(req);
  const { authType, address } = sessionWallet(req);
  return Boolean(
    (resource?.user_id && viewerId && String(resource.user_id) === viewerId)
    || (
      authType === 'wallet'
      && address
      && resource?.buyer
      && String(resource.buyer).toLowerCase() === String(address).toLowerCase()
    )
  );
}

function isWalletStoreOwner(req, resource) {
  const { authType, address } = sessionWallet(req);
  return Boolean(
    authType === 'wallet'
    && address
    && resource?.buyer
    && String(resource.buyer).toLowerCase() === String(address).toLowerCase()
  );
}

async function canReadStoreResource(req, resource, resolved = null) {
  if (isStoreOwner(req, resource)) return true;
  const storeAccess = resolved || await resolveStoreAccess(req);
  if (storeAccess.access?.dataScope === 'global') return true;
  if (
    storeAccess.access?.dataScope === 'domain'
    && resource?.user_id
    && await accessResolver.canViewContact(
      storeAccess.access,
      resource.user_id,
      storeAccess.viewerId
    )
  ) {
    return true;
  }
  return false;
}

async function canWriteStoreResource(req, resource, resolved = null) {
  const storeAccess = resolved || await resolveStoreAccess(req);
  if (accessResolver.isPlatformEditor(storeAccess.access)) return true;
  return Boolean(
    storeAccess.access?.dataScope === 'domain'
    && storeAccess.access?.isDomainAdmin
    && accessResolver.hasActionPermission(storeAccess.access, PERMISSIONS.EDIT_DOMAIN_CONTACTS)
    && resource?.user_id
    && await accessResolver.canViewContact(
      storeAccess.access,
      resource.user_id,
      storeAccess.viewerId
    )
  );
}

function storeAccessError(message = 'Нет доступа к заказу') {
  const err = new Error(message);
  err.status = 403;
  err.expose = true;
  err.code = 'STORE_ACCESS_DENIED';
  return err;
}

router.get('/settings', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const settings = await store.getSettings();
    res.json(settings);
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/settings', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const settings = await store.saveSettings({
      ...req.body,
      updatedBy: actorId(req),
    });
    res.json(settings);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/treasury-tokens', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const tokens = await store.listTreasuryTokens({
      treasury_address: req.query.treasury_address || req.query.treasury || undefined,
      chain_id: req.query.chain_id || req.query.chainId || undefined,
    });
    res.json({ tokens });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/discover-book', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const data = await store.discoverBook(req.body?.primary_dle_address || req.body?.dleAddress);
    res.json(data);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/resolve-token', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const token = await store.resolveToken(req.body?.address || req.body?.tokenAddress, {
      standard: req.body?.standard || req.body?.receipt_standard || 'erc20',
      erc1155TokenId: req.body?.receipt_erc1155_token_id || req.body?.erc1155TokenId,
    });
    res.json({ token });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/catalog', async (req, res) => {
  try {
    const reserved = new Set([
      'section_id', 'section', 'slug', 'catalog_section', 'owner', 'created_by', 'include_external',
    ]);
    const facets = {};
    if (req.query.catalog_section) facets.section = req.query.catalog_section;
    else if (req.query.group) facets.section = req.query.group;
    for (const [k, v] of Object.entries(req.query || {})) {
      if (reserved.has(k)) continue;
      if (typeof v === 'string' && v.trim()) facets[k] = v.trim();
    }
    const localProducts = await store.listProducts({
      publishedOnly: true,
      sectionId: req.query.section_id || null,
      sectionSlug: req.query.section || req.query.slug || null,
      facets,
      createdBy: req.query.owner || req.query.created_by || null,
    });
    const hasLocalFilters = Boolean(
      req.query.section_id
      || req.query.section
      || req.query.slug
      || req.query.owner
      || req.query.created_by
      || Object.keys(facets).length > 0
    );
    let products = localProducts;
    if (req.query.include_external !== '0' && !hasLocalFilters) {
      try {
        const externalProducts = await storeExternal.listPublicExternalProducts();
        if (externalProducts.length) products = [...localProducts, ...externalProducts];
      } catch (extErr) {
        logger.warn('[store] external catalog failed:', extErr.message);
      }
    }
    res.json({ products });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/catalog/:id', async (req, res) => {
  try {
    const product = await store.getProduct(req.params.id, { publishedOnly: true });
    try {
      const { viewsCount } = await store.recordProductView(req.params.id);
      product.views_count = viewsCount;
    } catch (viewErr) {
      // страница товара всё равно отдаётся
      console.warn('[store] recordProductView:', viewErr.message);
    }
    res.json({ product });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/products/:id/reviews', async (req, res) => {
  try {
    const reviews = await storeReviews.listReviewsPublic(req.params.id);
    res.json({ reviews });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/products/:id/review', requireAuth, async (req, res) => {
  try {
    const { authType, address } = sessionWallet(req);
    if (authType !== 'wallet' || !address) {
      const err = new Error('Нужна SIWE-сессия кошелька');
      err.status = 403;
      err.expose = true;
      err.code = 'WALLET_AUTH_REQUIRED';
      throw err;
    }
    const review = await storeReviews.upsertReview({
      productId: req.params.id,
      buyer: store.normalizeAddress(address),
      userId: req.session?.userId != null ? String(req.session.userId) : null,
      stars: req.body?.stars,
      body: req.body?.body,
    });
    res.json({ review });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/reviews/:id/reply', requireAuth, requirePermission(PERMISSIONS.VIEW_CRM), async (req, res) => {
  try {
    const reply = await storeReviews.addReply({
      reviewId: req.params.id,
      authorUserId: actorId(req),
      body: req.body?.body,
    });
    res.status(201).json({ reply });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/activity', requireAuth, requirePermission(PERMISSIONS.VIEW_CRM), async (req, res) => {
  try {
    const events = await storeReviews.listActivity({ limit: req.query.limit });
    res.json({ events });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/cabinet/ask', requireAuth, async (req, res) => {
  try {
    const { authType, address } = sessionWallet(req);
    if (authType !== 'wallet' || !address) {
      const err = new Error('Нужна SIWE-сессия кошелька');
      err.status = 403;
      err.expose = true;
      throw err;
    }
    const ids = Array.isArray(req.body?.productIds || req.body?.product_ids)
      ? (req.body.productIds || req.body.product_ids)
      : [];
    if (!ids.length) {
      const err = new Error('Отметьте хотя бы одну карточку');
      err.status = 400;
      err.expose = true;
      throw err;
    }
    const sessionId = req.session?.userId != null ? String(req.session.userId) : null;
    const crm = await canViewCrm(req);
    const requested = req.body?.contactId != null ? String(req.body.contactId) : '';
    let contactId = sessionId;
    if (crm && requested && !requested.startsWith('guest_')) {
      contactId = requested;
    }
    await storeReviews.recordStoreAsk({
      userId: contactId,
      buyer: store.normalizeAddress(address),
      productIds: ids.map(String),
    });
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/orders/contact/:userId', requireAuth, async (req, res) => {
  try {
    const target = String(req.params.userId || '');
    const selfId = req.session?.userId != null ? String(req.session.userId) : '';
    const { authType, address } = sessionWallet(req);
    const { access } = await resolveStoreAccess(req);
    const canReadTarget = selfId === target
      || access?.dataScope === 'global'
      || (
        access?.dataScope === 'domain'
        && await accessResolver.canViewContact(access, target, selfId)
      );
    if (!canReadTarget) throw storeAccessError('Нет доступа к заказам');
    if (selfId === target && access?.dataScope !== 'global') {
      if (authType !== 'wallet' || !address) {
        const err = new Error('Нужна SIWE-сессия кошелька');
        err.status = 403;
        err.expose = true;
        throw err;
      }
    }
    const orders = selfId !== target
      ? await store.listOrdersForUserId(target)
      : await store.listOrdersMine(address);
    res.json({ orders });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/products', requireAuth, async (req, res) => {
  try {
    const accessResolver = require('../services/accessResolverService');
    const viewerId = actorId(req);
    const access = await accessResolver.resolveAccess(viewerId);
    const role = await getUserRole(req);
    const isEditor = hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS)
      || access?.dataScope === 'global';
    const canOwn = hasPermission(role, PERMISSIONS.CREATE_OWN_ARTICLES);
    const canDomain = access?.dataScope === 'domain'
      && accessResolver.hasActionPermission(access, PERMISSIONS.EDIT_DOMAIN_CONTACTS);
    if (!isEditor && !canOwn && !canDomain) {
      return res.status(403).json({ success: false, error: 'Доступ запрещен' });
    }

    const ownerRaw = req.query.owner || req.query.created_by || null;
    const profileOwnerId = accessResolver.parseProfileOwnerId(ownerRaw);
    let createdBy = null;

    if (profileOwnerId) {
      const { requestWantsFreshAccess } = require('../middleware/permissions');
      const gate = await accessResolver.assertCanAccessProfileOwnedData(viewerId, profileOwnerId, {
        fresh: requestWantsFreshAccess(req),
      });
      if (!gate.ok) {
        return res.status(gate.status || 403).json({ success: false, error: gate.error || 'Forbidden' });
      }
      createdBy = profileOwnerId;
    } else if (access?.dataScope === 'global' || isEditor) {
      createdBy = null;
    } else {
      createdBy = viewerId;
    }

    const moderationStatus = req.query.moderation_status || req.query.status || null;
    const products = await store.listProducts({
      publishedOnly: false,
      createdBy,
      moderationStatus: moderationStatus || null,
    });
    res.json({ products });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/products/:id', requireAuth, async (req, res) => {
  try {
    const role = await getUserRole(req);
    const isEditor = hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS);
    const product = await store.getProduct(req.params.id);
    if (!isEditor && String(product.created_by || '') !== String(actorId(req))) {
      return res.status(403).json({ success: false, error: 'Доступ запрещен' });
    }
    res.json({ product });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/products', requireAuth, async (req, res) => {
  try {
    const role = await getUserRole(req);
    const isEditor = hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS);
    const canOwn = hasPermission(role, PERMISSIONS.CREATE_OWN_ARTICLES);
    if (!isEditor && !canOwn) {
      return res.status(403).json({ success: false, error: 'Доступ запрещен' });
    }
    const product = await store.createProduct(req.body || {}, actorId(req), { asEditor: isEditor });
    res.status(201).json({ product });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/products/import', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const result = await store.importProducts(req.body?.rows || req.body?.products || [], actorId(req));
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/products/:id', requireAuth, async (req, res) => {
  try {
    const role = await getUserRole(req);
    const isEditor = hasPermission(role, PERMISSIONS.MANAGE_LEGAL_DOCS);
    const product = await store.getProduct(req.params.id);
    if (!isEditor && String(product.created_by || '') !== String(actorId(req))) {
      return res.status(403).json({ success: false, error: 'Доступ запрещен' });
    }
    const updated = await store.updateProduct(req.params.id, req.body || {}, { asEditor: isEditor });
    res.json({ product: updated });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/products/:id/approve', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const product = await store.approveProduct(req.params.id, req.session?.userId);
    res.json({ product });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/products/:id/return', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const product = await store.returnProduct(
      req.params.id,
      req.session?.userId,
      req.body?.note || req.body?.moderation_note || ''
    );
    res.json({ product });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/orders/mine', requireAuth, async (req, res) => {
  try {
    const { authType, address } = sessionWallet(req);
    if (authType !== 'wallet' || !address) {
      const err = new Error('Нужна SIWE-сессия кошелька');
      err.status = 403;
      err.expose = true;
      err.code = 'WALLET_AUTH_REQUIRED';
      throw err;
    }
    const orders = await store.listOrdersMine(address);
    res.json({ orders });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/orders', requireAuth, async (req, res) => {
  try {
    const storeAccess = await resolveStoreAccess(req);
    const { authType, address } = sessionWallet(req);
    const candidates = await store.listOrdersCrm({
      status: req.query.status || '',
      q: req.query.q || req.query.search || '',
      access: storeAccess.access,
      viewerUserId: storeAccess.viewerId,
      buyerAddress: authType === 'wallet' ? address : null,
    });
    const orders = [];
    for (const order of candidates) {
      if (await canReadStoreResource(req, order, storeAccess)) orders.push(order);
    }
    res.json({ orders });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders', requireAuth, async (req, res) => {
  try {
    const { authType, address } = sessionWallet(req);
    if (authType !== 'wallet' || !address) {
      const err = new Error('Оплата только через SIWE wallet');
      err.status = 403;
      err.expose = true;
      err.code = 'WALLET_AUTH_REQUIRED';
      throw err;
    }
    const buyer = store.normalizeAddress(req.body?.buyer || address);
    if (buyer.toLowerCase() !== String(address).toLowerCase()) {
      const err = new Error('Кошелёк в заявке должен совпадать с сессией');
      err.status = 403;
      err.expose = true;
      err.code = 'BUYER_MISMATCH';
      throw err;
    }
    const order = await store.createOrder({
      productId: req.body?.productId || req.body?.product_id,
      buyerAddress: buyer,
      userId: req.session?.userId != null ? String(req.session.userId) : null,
      qty: req.body?.qty || 1,
    });
    res.status(201).json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/orders/:id', requireAuth, async (req, res) => {
  try {
    const order = await store.getOrder(req.params.id);
    if (!(await canReadStoreResource(req, order))) throw storeAccessError();
    res.json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/check-payment', requireAuth, async (req, res) => {
  try {
    const order = await store.getOrder(req.params.id);
    if (!isWalletStoreOwner(req, order) && !(await canWriteStoreResource(req, order))) {
      throw storeAccessError();
    }
    const updated = await store.checkOrderPayment(req.params.id, {
      txHashHint: req.body?.txHash || req.body?.tx_hash || null,
    });
    res.json({ order: updated });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/cancel', requireAuth, async (req, res) => {
  try {
    const { authType, address } = sessionWallet(req);
    const existing = await store.getOrder(req.params.id);
    const owner = isWalletStoreOwner(req, existing);
    const force = !owner && await canWriteStoreResource(req, existing);
    if (!owner && !force) throw storeAccessError();
    const order = await store.cancelOrder(req.params.id, {
      buyer: authType === 'wallet' ? address : null,
      force,
    });
    res.json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/mark-fulfilled', requireAuth, async (req, res) => {
  try {
    const existing = await store.getOrder(req.params.id);
    if (!(await canWriteStoreResource(req, existing))) throw storeAccessError();
    const order = await store.markOrderFulfilled(req.params.id);
    res.json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/mark-refunded', requireAuth, async (req, res) => {
  try {
    const existing = await store.getOrder(req.params.id);
    if (!(await canWriteStoreResource(req, existing))) throw storeAccessError();
    const order = await store.markOrderRefunded(req.params.id);
    res.json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/prepare-fulfillment', requireAuth, async (req, res) => {
  try {
    const existing = await store.getOrder(req.params.id);
    if (!(await canWriteStoreResource(req, existing))) throw storeAccessError();
    const data = await store.prepareFulfillment(req.params.id, {
      tokenIds: req.body?.tokenIds || req.body?.token_ids,
      erc1155TokenId: req.body?.erc1155TokenId || req.body?.receipt_erc1155_token_id,
    });
    res.json(data);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/settings/pull-treasury', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const data = await store.pullTreasuryFromModule();
    res.json(data);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/prepare-refund', requireAuth, async (req, res) => {
  try {
    const existing = await store.getOrder(req.params.id);
    if (!(await canWriteStoreResource(req, existing))) throw storeAccessError();
    const data = await store.prepareRefund(req.params.id);
    res.json(data);
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/link-fulfillment-proposal', requireAuth, async (req, res) => {
  try {
    const existing = await store.getOrder(req.params.id);
    if (!(await canWriteStoreResource(req, existing))) throw storeAccessError();
    const order = await store.markFulfillmentProposed(req.params.id, req.body?.proposalId);
    res.json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/orders/:id/link-refund-proposal', requireAuth, async (req, res) => {
  try {
    const existing = await store.getOrder(req.params.id);
    if (!(await canWriteStoreResource(req, existing))) throw storeAccessError();
    const order = await store.markRefundProposed(req.params.id, req.body?.proposalId);
    res.json({ order });
  } catch (error) {
    sendError(res, error);
  }
});

// --- V2: sections ---
router.get('/sections', async (req, res) => {
  try {
    const activeOnly = String(req.query.active || '') === '1' || String(req.query.published || '') === '1';
    const sections = await storeV2.listSections({ activeOnly });
    res.json({ sections });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/sections/by-slug/:slug', async (req, res) => {
  try {
    const section = await storeV2.getSectionBySlug(req.params.slug);
    res.json({ section });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/sections', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const section = await storeV2.createSection(req.body || {});
    res.status(201).json({ section });
  } catch (error) {
    sendError(res, error);
  }
});

router.put('/sections/:id', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const section = await storeV2.updateSection(req.params.id, req.body || {});
    res.json({ section });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/sections/:id', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    await storeV2.deleteSection(req.params.id);
    res.json({ ok: true });
  } catch (error) {
    sendError(res, error);
  }
});

// --- V2: checkout / cart ---
router.post('/checkouts', requireAuth, async (req, res) => {
  try {
    const { authType, address } = sessionWallet(req);
    if (authType !== 'wallet' || !address) {
      const err = new Error('Нужна SIWE-сессия кошелька');
      err.status = 403;
      err.expose = true;
      err.code = 'WALLET_AUTH_REQUIRED';
      throw err;
    }
    const checkout = await storeV2.createCheckout({
      items: req.body?.items || [],
      buyerAddress: address,
      userId: actorId(req),
    });
    res.status(201).json({ checkout });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/checkouts/:id', requireAuth, async (req, res) => {
  try {
    const checkout = await storeV2.getCheckout(req.params.id);
    if (!(await canReadStoreResource(req, checkout))) throw storeAccessError('Нет доступа');
    res.json({ checkout });
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/checkouts', requireAuth, async (req, res) => {
  try {
    const storeAccess = await resolveStoreAccess(req);
    const candidates = await storeV2.listCheckoutsCrm();
    const checkouts = [];
    for (const checkout of candidates) {
      if (await canReadStoreResource(req, checkout, storeAccess)) checkouts.push(checkout);
    }
    res.json({ checkouts });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/checkouts/:id/check-payment', requireAuth, async (req, res) => {
  try {
    const existing = await storeV2.getCheckout(req.params.id);
    if (!isWalletStoreOwner(req, existing) && !(await canWriteStoreResource(req, existing))) {
      throw storeAccessError('Нет доступа');
    }
    const checkout = await storeV2.checkCheckoutPayment(req.params.id, {
      txHashHint: req.body?.txHash || req.body?.tx_hash || null,
    });
    res.json({ checkout });
  } catch (error) {
    sendError(res, error);
  }
});

// --- Внешние витрины (TZ_STORE_EXTERNAL_SOURCES, этап 1) ---

router.get('/external-sources', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (_req, res) => {
  try {
    const sources = await storeExternal.listSourcesForEditor();
    res.json({ sources });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/external-sources', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const source = await storeExternal.createSource(req.body || {}, { ownHost: req.hostname });
    res.status(201).json({ source });
  } catch (error) {
    sendError(res, error);
  }
});

router.patch('/external-sources/:id', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const source = await storeExternal.updateSource(req.params.id, req.body || {});
    res.json({ source });
  } catch (error) {
    sendError(res, error);
  }
});

router.post('/external-sources/:id/sync', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const source = await storeExternal.syncSource(req.params.id);
    res.json({ source });
  } catch (error) {
    sendError(res, error);
  }
});

router.delete('/external-sources/:id', requireAuth, requirePermission(PERMISSIONS.MANAGE_LEGAL_DOCS), async (req, res) => {
  try {
    const result = await storeExternal.deleteSource(req.params.id);
    res.json(result);
  } catch (error) {
    sendError(res, error);
  }
});

module.exports = router;
