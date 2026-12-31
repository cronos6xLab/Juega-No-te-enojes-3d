import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTipPopoverPosition,
  loadOnboardingState,
  markOnboardingTourSeen,
  ONBOARDING_STORAGE_KEY,
  PLAYING_ONBOARDING_STEPS,
  saveOnboardingState,
  shouldAutoStartTour,
  TITLE_ONBOARDING_STEPS,
} from './onboarding';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

test('onboarding persistence defaults to unseen and handles corrupt storage safely', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(loadOnboardingState(storage), {
    titleSeen: false,
    playingSeen: false,
  });

  storage.setItem(ONBOARDING_STORAGE_KEY, '{bad-json');
  assert.deepEqual(loadOnboardingState(storage), {
    titleSeen: false,
    playingSeen: false,
  });

  const next = markOnboardingTourSeen(loadOnboardingState(storage), 'title');
  saveOnboardingState(next, storage);
  assert.deepEqual(loadOnboardingState(storage), {
    titleSeen: true,
    playingSeen: false,
  });
});

test('shouldAutoStartTour triggers only once per tour and respects autostart and modals', () => {
  const fresh = { titleSeen: false, playingSeen: false };
  assert.equal(
    shouldAutoStartTour({
      tourId: 'title',
      state: fresh,
      autostartSuppressed: false,
      hasBlockingModal: false,
    }),
    true,
  );
  assert.equal(
    shouldAutoStartTour({
      tourId: 'title',
      state: fresh,
      autostartSuppressed: true,
      hasBlockingModal: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoStartTour({
      tourId: 'playing',
      state: fresh,
      autostartSuppressed: false,
      hasBlockingModal: true,
    }),
    false,
  );

  const seenTitle = markOnboardingTourSeen(fresh, 'title');
  assert.equal(
    shouldAutoStartTour({
      tourId: 'title',
      state: seenTitle,
      autostartSuppressed: false,
      hasBlockingModal: false,
    }),
    false,
  );
  assert.equal(
    shouldAutoStartTour({
      tourId: 'playing',
      state: seenTitle,
      autostartSuppressed: false,
      hasBlockingModal: false,
    }),
    true,
  );
});

test('computeTipPopoverPosition keeps popovers clamped inside desktop and mobile viewports', () => {
  // Desktop left-sidebar button -> should open to the right
  const desktopPos = computeTipPopoverPosition({
    targetRect: { top: 260, left: 48, width: 320, height: 48, right: 368, bottom: 308 },
    viewportWidth: 1440,
    viewportHeight: 900,
    popoverWidth: 300,
    popoverHeight: 170,
    preferredPlacement: 'right',
  });
  assert.equal(desktopPos.placement, 'right');
  assert.ok(desktopPos.left >= 368);
  assert.ok(desktopPos.left + desktopPos.width <= 1440 - 12);

  // Desktop top-right HUD button -> should open below and never clip right edge
  const topRightPos = computeTipPopoverPosition({
    targetRect: { top: 20, left: 1380, width: 40, height: 40, right: 1420, bottom: 60 },
    viewportWidth: 1440,
    viewportHeight: 900,
    popoverWidth: 300,
    popoverHeight: 170,
    preferredPlacement: 'bottom',
  });
  assert.equal(topRightPos.placement, 'bottom');
  assert.ok(topRightPos.left + topRightPos.width <= 1440 - 12);
  assert.ok(topRightPos.top >= 60);

  // Mobile 390x844 bottom sheet button -> must clamp cleanly within 390px without horizontal overflow
  const mobilePos = computeTipPopoverPosition({
    targetRect: { top: 520, left: 28, width: 334, height: 44, right: 362, bottom: 564 },
    viewportWidth: 390,
    viewportHeight: 844,
    popoverWidth: 310,
    popoverHeight: 180,
    preferredPlacement: 'right',
  });
  assert.ok(mobilePos.left >= 12);
  assert.ok(mobilePos.left + mobilePos.width <= 390 - 12);
  assert.ok(mobilePos.top >= 12);
  assert.ok(mobilePos.top + 180 <= 844 - 12);

  // Offscreen / missing target falls back to centered position
  const centered = computeTipPopoverPosition({
    targetRect: null,
    viewportWidth: 390,
    viewportHeight: 844,
    popoverWidth: 300,
    popoverHeight: 160,
  });
  assert.equal(centered.placement, 'center');
  assert.ok(centered.left >= 12 && centered.left + centered.width <= 390 - 12);
});

test('onboarding step lists have unique ids and non-empty Spanish copy', () => {
  const all = [...TITLE_ONBOARDING_STEPS, ...PLAYING_ONBOARDING_STEPS];
  const ids = new Set(all.map((s) => s.id));
  assert.equal(ids.size, all.length);
  for (const step of all) {
    assert.ok(step.title.trim().length >= 4);
    assert.ok(step.description.trim().length >= 20);
    assert.ok(step.targetSelector.startsWith('[data-tour='));
  }
});
