import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Lightbulb, X } from 'lucide-react';
import {
  computeTipPopoverPosition,
  type OnboardingStep,
  type RectBox,
  type TipPopoverPosition,
} from '../game/onboarding';

interface OnboardingTourProps {
  steps: OnboardingStep[];
  active: boolean;
  onComplete: () => void;
  onSkip: () => void;
}

const DEFAULT_POPOVER_WIDTH = 308;
const DEFAULT_POPOVER_HEIGHT = 176;

export function OnboardingTour({
  steps,
  active,
  onComplete,
  onSkip,
}: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [position, setPosition] = useState<TipPopoverPosition | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const currentStep = steps[stepIndex] ?? null;
  const isLastStep = stepIndex >= steps.length - 1;

  // Reset step index whenever the tour activates or step set changes
  useEffect(() => {
    if (active) {
      setStepIndex(0);
    }
  }, [active, steps]);

  const measureAndPosition = useCallback(() => {
    if (!active || !currentStep) return;
    const el = document.querySelector<HTMLElement>(currentStep.targetSelector);
    let rectBox: RectBox | null = null;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rectBox = {
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
          right: r.right,
          bottom: r.bottom,
        };
      }
    }
    setTargetRect(rectBox);

    const measuredW = popoverRef.current?.offsetWidth || DEFAULT_POPOVER_WIDTH;
    const measuredH = popoverRef.current?.offsetHeight || DEFAULT_POPOVER_HEIGHT;

    const nextPos = computeTipPopoverPosition({
      targetRect: rectBox,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      popoverWidth: measuredW,
      popoverHeight: measuredH,
      preferredPlacement: currentStep.preferredPlacement,
    });
    setPosition(nextPos);
  }, [active, currentStep]);

  // Scroll target smoothly into view if inside a scrollable container (e.g. mobile bottom sheet)
  useEffect(() => {
    if (!active || !currentStep) return;
    const el = document.querySelector<HTMLElement>(currentStep.targetSelector);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
    const t1 = window.setTimeout(measureAndPosition, 60);
    const t2 = window.setTimeout(measureAndPosition, 260);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [active, currentStep, measureAndPosition]);

  useLayoutEffect(() => {
    if (!active) return;
    measureAndPosition();
    const onResizeOrScroll = () => measureAndPosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [active, measureAndPosition]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onSkip();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isLastStep) {
          onComplete();
        } else {
          setStepIndex((i) => Math.min(steps.length - 1, i + 1));
        }
      } else if (e.key === 'ArrowLeft' && stepIndex > 0) {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, isLastStep, onComplete, onSkip, stepIndex, steps.length]);

  if (!active || !currentStep || !position) return null;

  const pad = 5;

  return (
    <div
      className="fixed inset-0 z-40 pointer-events-none"
      aria-live="polite"
      data-testid="onboarding-tour"
    >
      {/* Subtle non-blocking highlight ring around the exact explained control */}
      {targetRect && (
        <div
          aria-hidden="true"
          data-testid="onboarding-spotlight"
          className="fixed rounded-2xl border-2 border-stone-900 shadow-[0_0_0_4px_rgba(250,248,244,0.88),0_10px_28px_rgba(28,25,23,0.18)] transition-all duration-200 pointer-events-none"
          style={{
            top: Math.max(2, targetRect.top - pad),
            left: Math.max(2, targetRect.left - pad),
            width: targetRect.width + pad * 2,
            height: targetRect.height + pad * 2,
          }}
        />
      )}

      {/* Floating Tip Popover Card */}
      <div
        ref={popoverRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="onboarding-tip-title"
        data-testid="onboarding-popover"
        data-step-id={currentStep.id}
        className="fixed pointer-events-auto bg-[#faf8f4] border border-stone-900/18 rounded-2xl shadow-xl p-4 text-stone-900 transition-opacity duration-150"
        style={{
          top: position.top,
          left: position.left,
          width: position.width,
        }}
      >
        {/* Directional Pointer Caret */}
        {position.placement === 'right' && position.arrowY !== null && (
          <span
            aria-hidden="true"
            className="absolute -left-1.5 w-3 h-3 bg-[#faf8f4] border-l border-b border-stone-900/18 rotate-45"
            style={{ top: position.arrowY - 6 }}
          />
        )}
        {position.placement === 'left' && position.arrowY !== null && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 w-3 h-3 bg-[#faf8f4] border-r border-t border-stone-900/18 rotate-45"
            style={{ top: position.arrowY - 6 }}
          />
        )}
        {position.placement === 'bottom' && position.arrowX !== null && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 w-3 h-3 bg-[#faf8f4] border-l border-t border-stone-900/18 rotate-45"
            style={{ left: position.arrowX - 6 }}
          />
        )}
        {position.placement === 'top' && position.arrowX !== null && (
          <span
            aria-hidden="true"
            className="absolute -bottom-1.5 w-3 h-3 bg-[#faf8f4] border-r border-b border-stone-900/18 rotate-45"
            style={{ left: position.arrowX - 6 }}
          />
        )}

        {/* Top Meta Row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500 tabular-nums">
            <Lightbulb className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              Tip {stepIndex + 1} de {steps.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Cerrar tips"
            className="w-7 h-7 rounded-lg text-stone-400 hover:text-stone-900 hover:bg-stone-200/70 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Copy */}
        <h3
          id="onboarding-tip-title"
          className="mt-1.5 text-sm font-bold text-stone-950 leading-snug"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          {currentStep.title}
        </h3>
        <p className="mt-1 text-xs text-stone-600 leading-relaxed">
          {currentStep.description}
        </p>

        {/* Actions */}
        <div className="mt-3.5 pt-2.5 border-t border-stone-200/80 flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="onboarding-skip-btn"
            onClick={onSkip}
            className="text-xs font-medium text-stone-500 hover:text-stone-900 transition-colors cursor-pointer whitespace-nowrap"
          >
            Omitir
          </button>

          <div className="flex items-center gap-1.5">
            {stepIndex > 0 && (
              <button
                type="button"
                data-testid="onboarding-prev-btn"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="h-8 px-2.5 rounded-lg border border-stone-300 bg-white text-xs font-medium text-stone-700 hover:bg-stone-100 transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Atrás
              </button>
            )}
            <button
              type="button"
              data-testid="onboarding-next-btn"
              onClick={() => {
                if (isLastStep) {
                  onComplete();
                } else {
                  setStepIndex((i) => Math.min(steps.length - 1, i + 1));
                }
              }}
              className="h-8 px-3 rounded-lg bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>{isLastStep ? '¡Entendido!' : 'Siguiente'}</span>
              {!isLastStep && <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
