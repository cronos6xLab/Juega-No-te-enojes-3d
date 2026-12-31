import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addCreditsToPass,
  buildCanonicalHardwareProfile,
  calculateOrderTotal,
  consumeOneCredit,
  emptyRoomCredits,
  generateAccessCode,
  getRoundsForTier,
  getTotalAvailableCredits,
  isValidAccessCode,
  normalizeAccessCode,
  ROOM_PACKAGES,
} from './billing';

test('Stripe pricing tiers match required MXN prices and rounds', () => {
  assert.equal(ROOM_PACKAGES.pack3.rounds, 3);
  assert.equal(ROOM_PACKAGES.pack3.priceMxn, 18);
  assert.equal(ROOM_PACKAGES.pack3.unitAmountCents, 1800);

  assert.equal(ROOM_PACKAGES.pack6.rounds, 6);
  assert.equal(ROOM_PACKAGES.pack6.priceMxn, 30);
  assert.equal(ROOM_PACKAGES.pack6.unitAmountCents, 3000);

  assert.equal(ROOM_PACKAGES.pack15.rounds, 15);
  assert.equal(ROOM_PACKAGES.pack15.priceMxn, 60);
  assert.equal(ROOM_PACKAGES.pack15.unitAmountCents, 6000);

  assert.equal(getRoundsForTier('free'), 1);
  assert.equal(getRoundsForTier('pack3'), 3);
  assert.equal(getRoundsForTier('pack6'), 6);
  assert.equal(getRoundsForTier('pack15'), 15);
});

test('calculateOrderTotal supports any valid quantity of rooms and clamps out-of-range inputs', () => {
  const single = calculateOrderTotal('pack3', 1);
  assert.equal(single.totalMxn, 18);
  assert.equal(single.totalAmountCents, 1800);
  assert.equal(single.totalRoundsAcrossRooms, 3);

  const multi = calculateOrderTotal('pack6', 4);
  assert.equal(multi.quantity, 4);
  assert.equal(multi.totalMxn, 120);
  assert.equal(multi.totalAmountCents, 12000);
  assert.equal(multi.totalRoundsAcrossRooms, 24);

  const bulk = calculateOrderTotal('pack15', 10);
  assert.equal(bulk.totalMxn, 600);
  assert.equal(bulk.totalRoundsAcrossRooms, 150);

  // Clamping boundaries
  assert.equal(calculateOrderTotal('pack3', 0).quantity, 1);
  assert.equal(calculateOrderTotal('pack3', -5).quantity, 1);
  assert.equal(calculateOrderTotal('pack3', 999).quantity, 20);
});

test('Creator access codes generate, normalize, and validate consistently', () => {
  const code = generateAccessCode();
  assert.equal(isValidAccessCode(code), true);
  assert.match(code, /^NTE-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  assert.equal(normalizeAccessCode('nte abcd 2345'), 'NTE-ABCD-2345');
  assert.equal(normalizeAccessCode('abcd2345'), 'NTE-ABCD-2345');
  assert.equal(isValidAccessCode('NTE-ABCD-2345'), true);
  assert.equal(isValidAccessCode('NTE-0000-1111'), false); // 0 and 1 excluded from alphabet
  assert.equal(isValidAccessCode('BAD'), false);
});

test('Room credit ledger adds and consumes credits accurately without going negative', () => {
  let credits = emptyRoomCredits();
  assert.equal(getTotalAvailableCredits(credits), 0);
  assert.equal(consumeOneCredit(credits, 'pack3'), null);

  credits = addCreditsToPass(credits, 'free', 1);
  credits = addCreditsToPass(credits, 'pack6', 3);
  assert.equal(getTotalAvailableCredits(credits), 4);

  const afterFree = consumeOneCredit(credits, 'free');
  assert.ok(afterFree);
  assert.equal(afterFree.free, 0);
  assert.equal(afterFree.pack6, 3);
  assert.equal(consumeOneCredit(afterFree, 'free'), null);

  const afterPack6 = consumeOneCredit(afterFree, 'pack6');
  assert.ok(afterPack6);
  assert.equal(afterPack6.pack6, 2);
  assert.equal(getTotalAvailableCredits(afterPack6), 2);
});

test('Cross-browser hardware fingerprint stays identical across Chrome vs Firefox GPU wrappers and orientation', () => {
  const chromeSignals = {
    screenWidth: 1920,
    screenHeight: 1080,
    pixelRatio: 2,
    colorDepth: 24,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    maxTouchPoints: 0,
    platform: 'MacIntel',
    timezone: 'America/Mexico_City',
    timezoneOffset: 360,
    language: 'es-MX',
    webglVendor: 'Google Inc. (Apple)',
    webglRenderer: 'ANGLE (Apple, Apple M2, OpenGL 4.1)',
    audioSampleRate: 48000,
    audioChannels: 2,
    canvasSignature: 'chrome-canvas-hash-111',
  };

  const safariOrFirefoxSignals = {
    screenWidth: 1080, // swapped orientation still normalizes to same physical dimensions
    screenHeight: 1920,
    pixelRatio: 2,
    colorDepth: 24,
    hardwareConcurrency: 8,
    deviceMemory: 0, // Safari hides deviceMemory
    maxTouchPoints: 0,
    platform: 'Macintosh',
    timezone: 'America/Mexico_City',
    timezoneOffset: 360,
    language: 'en-US', // different browser language
    webglVendor: 'Apple Inc.',
    webglRenderer: 'Apple, Apple M2,',
    audioSampleRate: 48000,
    audioChannels: 2,
    canvasSignature: 'firefox-canvas-hash-999',
  };

  const p1 = buildCanonicalHardwareProfile(chromeSignals);
  const p2 = buildCanonicalHardwareProfile(safariOrFirefoxSignals);

  assert.equal(p1.crossBrowserHardware, p2.crossBrowserHardware);
  assert.notEqual(p1.browserSpecific, p2.browserSpecific);
});
