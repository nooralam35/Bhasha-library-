import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activateProPlan,
  AFFILIATE_CONFIG,
  buildAffiliatePlatformLinks,
  buildUpiDeepLink,
  buildWhatsAppOrderUrl,
  DEFAULT_STORE_BOOKS,
  deleteStoreBook,
  exportRevenueAnalyticsCsv,
  exportStoreBooksJson,
  getRevenueAnalyticsSummary,
  importStoreBooksJson,
  loadProSubscriptionState,
  loadStoreBooks,
  resetProPlanToFree,
  resetRevenueAnalytics,
  resetStoreBooksToDefault,
  resolveNumericAdSenseSlot,
  sanitizeExternalHttpUrl,
  STORE_CATEGORIES,
  trackRevenueEvent,
  updateAffiliateConfig,
  upsertStoreBook,
  verifyStoreAdminPin,
} from '../src/services/monetization';

test('buildAffiliatePlatformLinks covers all 9 stores and respects custom/safe URLs', () => {
  const links = buildAffiliatePlatformLinks({
    title: 'NCERT Science Class 10',
    author: 'NCERT',
    isbn: '9788174506368',
    customUrls: {
      amazon: 'https://www.amazon.in/dp/B0EXAMPLE1',
      flipkart: 'javascript:alert(1)', // unsafe scheme must be discarded
    },
  });

  assert.equal(links.length, 9);
  const byId = Object.fromEntries(links.map((l) => [l.id, l]));

  assert.equal(byId.amazon.url, 'https://www.amazon.in/dp/B0EXAMPLE1');
  assert.equal(byId.amazon.isCustom, true);

  assert.equal(byId.flipkart.isCustom, false);
  assert.ok(byId.flipkart.url.startsWith('https://www.flipkart.com/search?'));
  assert.ok(byId.flipkart.url.includes(AFFILIATE_CONFIG.flipkartAffId));

  assert.ok(byId.meesho.url.includes('meesho.com'));
  assert.ok(byId.bookswagon.url.includes('bookswagon.com'));
  assert.ok(byId.sapnaonline.url.includes('sapnaonline.com'));
  assert.ok(byId.snapdeal.url.includes('snapdeal.com'));
  assert.ok(byId.kitabwala.url.includes('kitabwala.store'));
  assert.ok(byId.google_play.url.includes('play.google.com'));
  assert.ok(byId.kindle.url.includes('digital-text'));
  assert.equal(sanitizeExternalHttpUrl('javascript:void(0)'), null);
});

test('buildWhatsAppOrderUrl and buildUpiDeepLink format direct Indian orders accurately', () => {
  const waUrl = buildWhatsAppOrderUrl({
    bookTitle: 'Godaan',
    bookAuthor: 'Munshi Premchand',
    isbn: '9788126711536',
    unitPrice: 185,
    quantity: 2,
    customerName: 'Aarav',
    customerPhone: '9876543210',
    customerAddress: 'Lucknow',
    paymentMethod: 'UPI',
  });
  assert.ok(waUrl.startsWith(`https://wa.me/${AFFILIATE_CONFIG.ownerWhatsApp}?text=`));
  const decoded = decodeURIComponent(waUrl.split('?text=')[1]);
  assert.ok(decoded.includes('Godaan'));
  assert.ok(decoded.includes('₹370'));
  assert.ok(decoded.includes('Aarav'));

  const upi = buildUpiDeepLink({
    amountInr: 370,
    note: 'Book: Godaan',
  });
  assert.ok(upi.startsWith('upi://pay?'));
  assert.ok(upi.includes('am=370.00'));
  assert.ok(upi.includes('cu=INR'));
});

test('Pro subscription state persists in SafeStorage and reverts cleanly', () => {
  resetProPlanToFree();
  assert.equal(loadProSubscriptionState().isProUser, false);
  assert.equal(loadProSubscriptionState().plan, 'free');

  const activated = activateProPlan('yearly', 'UPI-TEST-999');
  assert.equal(activated.isProUser, true);
  assert.equal(activated.plan, 'yearly');

  const reloaded = loadProSubscriptionState();
  assert.equal(reloaded.isProUser, true);
  assert.equal(reloaded.plan, 'yearly');
  assert.equal(reloaded.paymentRef, 'UPI-TEST-999');

  resetProPlanToFree();
  assert.equal(loadProSubscriptionState().isProUser, false);
});

test('Store catalog CRUD, categories, and JSON import/export round-trip cleanly', () => {
  assert.equal(STORE_CATEGORIES.length, 8);
  const starter = resetStoreBooksToDefault();
  assert.equal(starter.length, DEFAULT_STORE_BOOKS.length);

  const addedList = upsertStoreBook({
    id: 'store-custom-test-1',
    title: 'UPSC Ethics Integrity & Aptitude',
    author: 'Lexicon Faculty',
    category: 'Competitive Exams (JEE/NEET/UPSC)',
    mrp: 599,
    price: 399,
    description: 'Comprehensive GS Paper 4 guide.',
    inStock: true,
  });
  assert.ok(addedList.some((b) => b.id === 'store-custom-test-1'));

  const jsonSnapshot = exportStoreBooksJson();
  const afterDelete = deleteStoreBook('store-custom-test-1');
  assert.equal(
    afterDelete.some((b) => b.id === 'store-custom-test-1'),
    false
  );

  const imported = importStoreBooksJson(jsonSnapshot, 'merge');
  assert.ok(imported.books.some((b) => b.id === 'store-custom-test-1'));
  assert.ok(loadStoreBooks().some((b) => b.id === 'store-custom-test-1'));

  resetStoreBooksToDefault();
});

test('Revenue analytics tracking, CSV export, and admin PIN validation work safely', () => {
  resetRevenueAnalytics();
  trackRevenueEvent({
    type: 'affiliate_click',
    platform: 'amazon',
    bookId: 'b1',
    bookTitle: 'Indian Polity',
    source: 'store_card',
  });
  trackRevenueEvent({
    type: 'direct_order_click',
    platform: 'whatsapp',
    bookId: 'b1',
    bookTitle: 'Indian Polity',
    source: 'direct_order_modal',
  });
  trackRevenueEvent({
    type: 'upgrade_click',
    plan: 'monthly',
    source: 'top_nav',
  });
  trackRevenueEvent({
    type: 'ad_impression',
    source: 'world_grid_bottom',
  });

  const summary = getRevenueAnalyticsSummary();
  assert.equal(summary.affiliateClicks, 1);
  assert.equal(summary.directOrderClicks, 1);
  assert.equal(summary.upgradeClicks, 1);
  assert.equal(summary.adImpressions, 1);
  assert.equal(summary.topBooks[0]?.title, 'Indian Polity');
  assert.equal(summary.topBooks[0]?.count, 2);

  const csv = exportRevenueAnalyticsCsv();
  assert.ok(csv.includes('affiliate_click'));
  assert.ok(csv.includes('Indian Polity'));

  assert.equal(verifyStoreAdminPin('1234'), true);
  assert.equal(verifyStoreAdminPin('0000'), false);
  updateAffiliateConfig({ storeAdminPin: '5678' });
  assert.equal(verifyStoreAdminPin('5678'), true);
  updateAffiliateConfig({ storeAdminPin: '1234' });
  resetRevenueAnalytics();
});

test('all Buy Books starter editions include verified original coverUrl and backfill legacy cached catalogs', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { safeStorage } = await import('../src/services/safeStorage');

  for (const book of DEFAULT_STORE_BOOKS) {
    const cleanUrl = sanitizeExternalHttpUrl(book.coverUrl);
    assert.ok(cleanUrl && cleanUrl.startsWith('https://'), `${book.id} must have verified HTTPS coverUrl`);
  }

  // Simulate returning user whose localStorage had older catalog entries without coverUrl
  const legacyBooks = DEFAULT_STORE_BOOKS.map(({ coverUrl: _omit, ...rest }) => rest);
  safeStorage.setJson('bhasha_store_catalog_v1', legacyBooks);
  const reloaded = loadStoreBooks();
  assert.equal(reloaded.length, DEFAULT_STORE_BOOKS.length);
  for (const book of reloaded) {
    assert.ok(book.coverUrl && book.coverUrl.startsWith('https://'), `${book.id} must backfill coverUrl on load`);
  }
  resetStoreBooksToDefault();

  const coverImgSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/BookCoverImage.tsx'),
    'utf8'
  );
  assert.ok(coverImgSrc.includes("params.set('isbn', safeIsbn)"));
  assert.ok(coverImgSrc.includes('resolveByMetadata'));

  const storeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StorefrontView.tsx'),
    'utf8'
  );
  assert.ok(storeSrc.includes('isbn={book.isbn}'));
  assert.ok(storeSrc.includes('isbn={selectedBook.isbn}'));
  assert.ok(storeSrc.includes('isbn={directOrderBook.isbn}'));
  assert.ok(storeSrc.includes('object-contain'));
});

test('StorefrontView uses streamlined Price Comparison summary, distinct Buy Direct focal button, minimum card spacing, and offline guard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const storeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/StorefrontView.tsx'),
    'utf8'
  );

  // Generous grid spacing between book cards (minimum gap-6 / 24px)
  assert.ok(storeSrc.includes('gap-6 sm:gap-7'));
  // Streamlined Price Comparison summary showing direct savings vs MRP
  assert.ok(storeSrc.includes('Price Comparison'));
  assert.ok(storeSrc.includes('Save ₹{savingsAmount} ({discountPct}%)'));
  assert.ok(!storeSrc.includes("handleAffiliateClick('amazon', book, 'store_card')"));
  // Distinct royal blue primary color on Buy Direct focal CTA
  assert.ok(storeSrc.includes('bg-[#1D4ED8] hover:bg-[#1E40AF]'));
  assert.ok(storeSrc.includes('Buy Direct'));
  // Offline-aware catalog handling
  assert.ok(storeSrc.includes('resourcePolicy.isOffline'));
});

test('AdSlot renders real Google AdSense <ins className="adsbygoogle"> and validates numeric slot IDs cleanly', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  assert.equal(resolveNumericAdSenseSlot('store-catalog-bottom', ''), null);
  assert.equal(resolveNumericAdSenseSlot('store-catalog-bottom', '9876543210'), '9876543210');
  assert.equal(resolveNumericAdSenseSlot('1122334455', '9876543210'), '1122334455');
  assert.equal(resolveNumericAdSenseSlot('123', 'abc'), null);

  const updated = updateAffiliateConfig({ adSenseSlotId: ' 4455667788-x ' });
  assert.equal(updated.adSenseSlotId, '4455667788');
  updateAffiliateConfig({ adSenseSlotId: '' });

  const adSlotSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdSlot.tsx'), 'utf8');
  assert.ok(adSlotSrc.includes('className="adsbygoogle'));
  assert.ok(adSlotSrc.includes('window.adsbygoogle = window.adsbygoogle || []'));
  assert.ok(adSlotSrc.includes('data-ad-client={cleanClient}'));
  assert.ok(adSlotSrc.includes('data-ad-slot={numericAdSlot}'));
});
