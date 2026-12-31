export type OnboardingTourId = 'title' | 'playing';

export interface OnboardingState {
  titleSeen: boolean;
  playingSeen: boolean;
}

export interface OnboardingStep {
  id: string;
  targetSelector: string;
  title: string;
  description: string;
  preferredPlacement?: 'right' | 'left' | 'top' | 'bottom';
}

export interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export interface TipPopoverPosition {
  top: number;
  left: number;
  width: number;
  placement: 'right' | 'left' | 'top' | 'bottom' | 'center';
  arrowX: number | null;
  arrowY: number | null;
}

export const ONBOARDING_STORAGE_KEY = 'nte_onboarding_tips_v1';

export const TITLE_ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'title-quickplay',
    targetSelector: '[data-tour="title-quickplay"]',
    title: 'Partida rápida gratis',
    description:
      'Juega al instante contra bots para practicar las reglas y probar el tablero 3D sin costo ni cuenta.',
    preferredPlacement: 'right',
  },
  {
    id: 'title-online',
    targetSelector: '[data-tour="title-online"]',
    title: 'Crea salas online',
    description:
      'Abre mesas multijugador con amigos y chat de voz. Tienes 1 ronda gratis para probar y pases de 3, 6 o 15 rondas con código de creador.',
    preferredPlacement: 'right',
  },
  {
    id: 'title-join',
    targetSelector: '[data-tour="title-join"]',
    title: 'Únete con un código',
    description:
      'Si alguien ya abrió una sala, toca aquí e ingresa el código de 5 letras para unirte directo a su mesa.',
    preferredPlacement: 'right',
  },
  {
    id: 'title-customize',
    targetSelector: '[data-tour="title-customize"]',
    title: 'Personaliza tu tablero 3D',
    description:
      'Elige cuántos brazos tendrá el tablero (de 3 a 8), cambia el acabado de la madera y selecciona o crea el color de tus canicas.',
    preferredPlacement: 'right',
  },
];

export const PLAYING_ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'hud-roll',
    targetSelector: '[data-tour="hud-roll"]',
    title: 'Lanza el dado en tu turno',
    description:
      'Pulsa este botón (o la barra espaciadora) cuando sea tu turno. Necesitas 1 o 6 para sacar una canica de base y luego tocar la jugada que prefieras.',
    preferredPlacement: 'top',
  },
  {
    id: 'hud-camera',
    targetSelector: '[data-tour="hud-camera"]',
    title: 'Cambia la cámara 3D',
    description:
      'Alterna entre vista Clásica, Cenital y Mi brazo. También puedes arrastrar el tablero con el dedo o ratón para girarlo libremente.',
    preferredPlacement: 'bottom',
  },
  {
    id: 'hud-resync',
    targetSelector: '[data-tour="hud-resync"]',
    title: 'Recarga si algo se traba',
    description:
      'Si tu conexión parpadea en una sala online o un turno tarda en actualizarse, toca aquí para resincronizar el tablero al instante.',
    preferredPlacement: 'bottom',
  },
  {
    id: 'hud-rules',
    targetSelector: '[data-tour="hud-rules"]',
    title: 'Reglas rápidas y sonido',
    description:
      'Abre las reglas en cualquier momento para revisar el atajo central, las capturas y los turnos extra, o silencia los efectos junto a este botón.',
    preferredPlacement: 'bottom',
  },
  {
    id: 'hud-pause',
    targetSelector: '[data-tour="hud-pause"]',
    title: 'Pausa y menú de ayuda',
    description:
      'Desde aquí pausas la partida, regresas al menú principal o puedes volver a ver estos tips cuando los necesites.',
    preferredPlacement: 'bottom',
  },
];

export const DEFAULT_ONBOARDING_STATE: OnboardingState = {
  titleSeen: false,
  playingSeen: false,
};

export function loadOnboardingState(storage?: Pick<Storage, 'getItem'> | null): OnboardingState {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return { ...DEFAULT_ONBOARDING_STATE };
    const raw = store.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
    const parsed = JSON.parse(raw) as Partial<OnboardingState>;
    return {
      titleSeen: parsed?.titleSeen === true,
      playingSeen: parsed?.playingSeen === true,
    };
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

export function saveOnboardingState(
  state: OnboardingState,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    store.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode failures
  }
}

export function markOnboardingTourSeen(
  prev: OnboardingState,
  tourId: OnboardingTourId,
): OnboardingState {
  if (tourId === 'title') {
    return { ...prev, titleSeen: true };
  }
  return { ...prev, playingSeen: true };
}

export function shouldAutoStartTour(params: {
  tourId: OnboardingTourId;
  state: OnboardingState;
  autostartSuppressed: boolean;
  hasBlockingModal: boolean;
}): boolean {
  if (params.autostartSuppressed || params.hasBlockingModal) return false;
  return params.tourId === 'title' ? !params.state.titleSeen : !params.state.playingSeen;
}

export function computeTipPopoverPosition(params: {
  targetRect: RectBox | null;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  popoverHeight: number;
  preferredPlacement?: 'right' | 'left' | 'top' | 'bottom';
  margin?: number;
  gap?: number;
}): TipPopoverPosition {
  const margin = params.margin ?? 12;
  const gap = params.gap ?? 14;
  const maxWidth = Math.max(220, params.viewportWidth - margin * 2);
  const width = Math.min(params.popoverWidth, maxWidth);
  const height = Math.min(params.popoverHeight, Math.max(120, params.viewportHeight - margin * 2));

  const clamp = (val: number, min: number, max: number) =>
    max <= min ? min : Math.max(min, Math.min(max, val));

  const t = params.targetRect;
  const isTargetVisible =
    t != null &&
    t.width > 0 &&
    t.height > 0 &&
    t.bottom > 0 &&
    t.top < params.viewportHeight &&
    t.right > 0 &&
    t.left < params.viewportWidth;

  if (!isTargetVisible || !t) {
    return {
      top: clamp((params.viewportHeight - height) / 2, margin, params.viewportHeight - height - margin),
      left: clamp((params.viewportWidth - width) / 2, margin, params.viewportWidth - width - margin),
      width,
      placement: 'center',
      arrowX: null,
      arrowY: null,
    };
  }

  const targetCenterX = t.left + t.width / 2;
  const targetCenterY = t.top + t.height / 2;

  const fitsRight = t.right + gap + width + margin <= params.viewportWidth;
  const fitsLeft = t.left - gap - width - margin >= 0;
  const fitsBottom = t.bottom + gap + height + margin <= params.viewportHeight;
  const fitsTop = t.top - gap - height - margin >= 0;

  const pref = params.preferredPlacement ?? 'bottom';
  const order: Array<'right' | 'left' | 'top' | 'bottom'> =
    pref === 'right'
      ? ['right', 'bottom', 'top', 'left']
      : pref === 'left'
        ? ['left', 'bottom', 'top', 'right']
        : pref === 'top'
          ? ['top', 'bottom', 'right', 'left']
          : ['bottom', 'top', 'right', 'left'];

  const fitsMap: Record<'right' | 'left' | 'top' | 'bottom', boolean> = {
    right: fitsRight,
    left: fitsLeft,
    top: fitsTop,
    bottom: fitsBottom,
  };

  const chosen = order.find((dir) => fitsMap[dir]) ?? null;

  if (chosen === 'right') {
    const left = clamp(t.right + gap, margin, params.viewportWidth - width - margin);
    const top = clamp(targetCenterY - height / 2, margin, params.viewportHeight - height - margin);
    return {
      top,
      left,
      width,
      placement: 'right',
      arrowX: null,
      arrowY: clamp(targetCenterY - top, 20, height - 20),
    };
  }

  if (chosen === 'left') {
    const left = clamp(t.left - gap - width, margin, params.viewportWidth - width - margin);
    const top = clamp(targetCenterY - height / 2, margin, params.viewportHeight - height - margin);
    return {
      top,
      left,
      width,
      placement: 'left',
      arrowX: null,
      arrowY: clamp(targetCenterY - top, 20, height - 20),
    };
  }

  if (chosen === 'top') {
    const top = clamp(t.top - gap - height, margin, params.viewportHeight - height - margin);
    const left = clamp(targetCenterX - width / 2, margin, params.viewportWidth - width - margin);
    return {
      top,
      left,
      width,
      placement: 'top',
      arrowX: clamp(targetCenterX - left, 22, width - 22),
      arrowY: null,
    };
  }

  if (chosen === 'bottom') {
    const top = clamp(t.bottom + gap, margin, params.viewportHeight - height - margin);
    const left = clamp(targetCenterX - width / 2, margin, params.viewportWidth - width - margin);
    return {
      top,
      left,
      width,
      placement: 'bottom',
      arrowX: clamp(targetCenterX - left, 22, width - 22),
      arrowY: null,
    };
  }

  // Tight mobile fallback: place in whichever vertical half has more space away from target
  const spaceAbove = t.top;
  const spaceBelow = params.viewportHeight - t.bottom;
  const left = clamp(targetCenterX - width / 2, margin, params.viewportWidth - width - margin);
  if (spaceAbove >= spaceBelow) {
    const top = clamp(t.top - gap - height, margin, params.viewportHeight - height - margin);
    return {
      top,
      left,
      width,
      placement: 'top',
      arrowX: clamp(targetCenterX - left, 22, width - 22),
      arrowY: null,
    };
  }
  const top = clamp(t.bottom + gap, margin, params.viewportHeight - height - margin);
  return {
    top,
    left,
    width,
    placement: 'bottom',
    arrowX: clamp(targetCenterX - left, 22, width - 22),
    arrowY: null,
  };
}
