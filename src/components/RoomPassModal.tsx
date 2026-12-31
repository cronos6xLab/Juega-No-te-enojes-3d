import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  Database,
  ExternalLink,
  Gift,
  KeyRound,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { LegalTab } from './LegalModal';
import type {
  BillingConfigSnapshot,
  DeviceTrialEligibility,
} from '../net/accessPassClient';
import {
  calculateOrderTotal,
  formatMxn,
  getRoundsForTier,
  getTierLabel,
  getTotalAvailableCredits,
  isValidAccessCode,
  MAX_ROOMS_PER_PURCHASE,
  normalizeAccessCode,
  ROOM_PACKAGE_LIST,
  type AccessPassSummary,
  type PaidRoomPackageId,
  type RoomTierId,
} from '../net/billing';

export type RoomPassModalTab = 'store' | 'code';

interface RoomPassModalProps {
  initialTab?: RoomPassModalTab;
  playerName: string;
  roomNameDraft: string;
  onRoomNameDraftChange: (name: string) => void;
  activeAccessCode: string;
  accessPass: AccessPassSummary | null;
  billingConfig: BillingConfigSnapshot;
  trialEligibility: DeviceTrialEligibility | null;
  trialLoading: boolean;
  connecting: boolean;
  noticeMessage: string | null;
  onClose: () => void;
  onClaimFreeRound: () => Promise<void>;
  onStartCheckout: (options: {
    packageId: PaidRoomPackageId;
    quantity: number;
    confirmPreviewSandbox?: boolean;
  }) => Promise<{
    mode: 'stripe' | 'preview' | 'unconfigured';
    checkoutUrl?: string | null;
    sessionId?: string;
    accessCode?: string;
    message?: string;
  }>;
  onVerifyStripeSession: (sessionId: string) => Promise<void>;
  onCreateRoomFromCredit: (tier: RoomTierId) => Promise<void>;
  onLoadAccessCode: (rawCode: string) => Promise<boolean>;
  onClearAccessCode: () => void;
  onOpenLegal: (tab: LegalTab) => void;
}

const CREDIT_TIERS: RoomTierId[] = ['free', 'pack3', 'pack6', 'pack15'];

export function RoomPassModal({
  initialTab = 'store',
  playerName,
  roomNameDraft,
  onRoomNameDraftChange,
  activeAccessCode,
  accessPass,
  billingConfig,
  trialEligibility,
  trialLoading,
  connecting,
  noticeMessage,
  onClose,
  onClaimFreeRound,
  onStartCheckout,
  onVerifyStripeSession,
  onCreateRoomFromCredit,
  onLoadAccessCode,
  onClearAccessCode,
  onOpenLegal,
}: RoomPassModalProps) {
  const [tab, setTab] = useState<RoomPassModalTab>(initialTab);
  const [selectedPkg, setSelectedPkg] = useState<PaidRoomPackageId>('pack6');
  const [quantity, setQuantity] = useState(1);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [codeInput, setCodeInput] = useState('');
  const [pendingStripeCheckout, setPendingStripeCheckout] = useState<{
    sessionId: string;
    checkoutUrl: string;
    accessCode: string;
  } | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const order = calculateOrderTotal(selectedPkg, quantity);
  const totalCredits = accessPass ? getTotalAvailableCredits(accessPass.credits) : 0;

  const handleCopyAccessCode = () => {
    if (!activeAccessCode) return;
    navigator.clipboard?.writeText(activeAccessCode).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleFreeClaim = async () => {
    setErrorMsg(null);
    setBusyAction('free');
    try {
      await onClaimFreeRound();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo activar la ronda gratis.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckout = async (confirmPreviewSandbox: boolean) => {
    setErrorMsg(null);
    setBusyAction('checkout');
    try {
      const result = await onStartCheckout({
        packageId: selectedPkg,
        quantity,
        confirmPreviewSandbox,
      });
      if (result.mode === 'stripe' && result.checkoutUrl && result.sessionId) {
        setPendingStripeCheckout({
          sessionId: result.sessionId,
          checkoutUrl: result.checkoutUrl,
          accessCode: result.accessCode ?? activeAccessCode,
        });
      } else if (result.mode === 'unconfigured') {
        setErrorMsg(
          result.message ??
            'Stripe no tiene configurada la clave secreta en el servidor.',
        );
      } else {
        setPendingStripeCheckout(null);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo completar el cobro.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyPending = async () => {
    if (!pendingStripeCheckout) return;
    setErrorMsg(null);
    setBusyAction('verify');
    try {
      await onVerifyStripeSession(pendingStripeCheckout.sessionId);
      setPendingStripeCheckout(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'El pago aún no aparece confirmado en Stripe.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateCredit = async (tier: RoomTierId) => {
    setErrorMsg(null);
    setBusyAction(`create_${tier}`);
    try {
      await onCreateRoomFromCredit(tier);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo crear la sala.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeAccessCode(codeInput);
    if (!isValidAccessCode(normalized)) {
      setErrorMsg('Escribe un código válido con formato NTE-XXXX-XXXX.');
      return;
    }
    setErrorMsg(null);
    setBusyAction('recover');
    try {
      const found = await onLoadAccessCode(normalized);
      if (!found) {
        setErrorMsg(
          'No encontramos ningún pase con ese código. Verifica los caracteres.',
        );
      } else {
        setCodeInput('');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo consultar el código.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const isBusy = busyAction !== null || connecting;

  return (
    <div className="fixed inset-0 z-30 bg-stone-950/45 flex items-center justify-center p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-pass-modal-title"
        className="w-full max-w-[540px] max-h-[90dvh] flex flex-col bg-[#faf8f4] border border-stone-900/15 rounded-2xl shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3.5 border-b border-stone-200/90 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="room-pass-modal-title"
              className="text-xl font-bold text-stone-900 leading-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Salas online y pases
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              Crea salas con Stripe en MXN · Accede desde cualquier navegador con tu código
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana de salas"
            className="w-8 h-8 rounded-lg hover:bg-stone-200/70 flex items-center justify-center text-stone-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 shrink-0">
          <div
            role="tablist"
            aria-label="Secciones de salas y código"
            className="grid grid-cols-2 gap-1 p-1 bg-stone-200/75 rounded-xl"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'store'}
              data-testid="tab-store"
              onClick={() => {
                setTab('store');
                setErrorMsg(null);
              }}
              className={`h-9 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                tab === 'store'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Comprar salas</span>
              <span className="hidden sm:inline">Crear / Comprar salas</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'code'}
              data-testid="tab-code"
              onClick={() => {
                setTab('code');
                setErrorMsg(null);
              }}
              className={`h-9 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                tab === 'code'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Mi código</span>
              <span className="hidden sm:inline">Mi código de acceso</span>
              {totalCredits > 0 && (
                <span className="font-mono text-[11px] text-emerald-700 tabular-nums shrink-0">
                  ({totalCredits})
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto thin-scroll px-5 py-4 space-y-4">
          {noticeMessage && (
            <div
              role="status"
              data-testid="billing-notice"
              className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-900 flex items-start gap-2"
            >
              <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>{noticeMessage}</span>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              data-testid="billing-error"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              {errorMsg}
            </div>
          )}

          {tab === 'store' ? (
            <>
              {/* Active Creator Code Strip */}
              {activeAccessCode && (
                <div className="rounded-xl bg-white border border-stone-200/90 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-[11px] text-stone-500">
                      Tu código de creador (válido en cualquier dispositivo)
                    </span>
                    <span
                      data-testid="store-access-code"
                      className="font-mono text-sm font-semibold tracking-[0.12em] text-stone-900 tabular-nums"
                    >
                      {activeAccessCode}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyAccessCode}
                    className="h-8 px-2.5 rounded-lg border border-stone-300 bg-stone-50 text-xs font-medium text-stone-700 hover:bg-stone-100 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copiar
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Ready-to-Use Room Credits */}
              {accessPass && totalCredits > 0 && (
                <section
                  aria-label="Salas listas para crear"
                  className="rounded-xl bg-white border border-stone-900/15 p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-stone-900">
                      Tus salas disponibles para abrir ahora
                    </h3>
                    <span className="text-xs text-stone-500 tabular-nums">
                      {totalCredits} {totalCredits === 1 ? 'sala lista' : 'salas listas'}
                    </span>
                  </div>

                  <div>
                    <label
                      htmlFor="modal-room-name-input"
                      className="block text-[11px] font-medium text-stone-500 mb-1"
                    >
                      Nombre para la nueva sala (opcional)
                    </label>
                    <input
                      id="modal-room-name-input"
                      type="text"
                      maxLength={28}
                      value={roomNameDraft}
                      onChange={(e) => onRoomNameDraftChange(e.target.value)}
                      placeholder={`Ej. Mesa de ${playerName.trim() || 'amigos'}`}
                      className="w-full h-9 px-3 rounded-lg bg-[#faf8f4] border border-stone-300 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-stone-900"
                    />
                  </div>

                  <ul className="space-y-1.5">
                    {CREDIT_TIERS.map((tier) => {
                      const count = accessPass.credits[tier] ?? 0;
                      if (count <= 0) return null;
                      const rounds = getRoundsForTier(tier);
                      return (
                        <li
                          key={tier}
                          className="flex items-center justify-between gap-2 py-2 px-3 rounded-lg bg-[#faf8f4] border border-stone-200/80"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-stone-900 truncate">
                              {getTierLabel(tier)}
                            </p>
                            <p className="text-[11px] text-stone-500 tabular-nums">
                              {count} {count === 1 ? 'sala disponible' : 'salas disponibles'} · {rounds}{' '}
                              {rounds === 1 ? 'ronda' : 'rondas'}
                            </p>
                          </div>
                          <button
                            type="button"
                            data-testid={`create-from-credit-${tier}`}
                            disabled={isBusy}
                            onClick={() => void handleCreateCredit(tier)}
                            className="h-9 px-3.5 rounded-lg bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            {busyAction === `create_${tier}` ? 'Creando…' : 'Crear sala'}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* 1 Free Round Section */}
              <section
                aria-label="Primera ronda gratis"
                className={`rounded-xl border p-3.5 space-y-2.5 ${
                  trialEligibility?.eligible
                    ? 'bg-emerald-50/55 border-emerald-300/80'
                    : 'bg-stone-100/80 border-stone-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {trialEligibility?.eligible ? (
                        <Gift className="w-4 h-4 text-emerald-700 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                      )}
                      <h3 className="text-xs font-semibold text-stone-900">
                        Primera ronda gratis · 1 ronda
                      </h3>
                    </div>
                    <p className="text-[11px] text-stone-600 mt-1 leading-relaxed">
                      {trialLoading
                        ? 'Verificando disponibilidad en este dispositivo…'
                        : trialEligibility?.eligible
                          ? 'Prueba una sala online completa de 1 ronda sin costo. Limitado estrictamente a 1 vez por dispositivo.'
                          : trialEligibility?.reason ??
                            'Este dispositivo ya utilizó su única ronda gratis.'}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-stone-800 tabular-nums shrink-0">
                    $0 MXN
                  </span>
                </div>

                {!trialLoading && trialEligibility?.eligible && (
                  <button
                    type="button"
                    data-testid="claim-free-round-btn"
                    disabled={isBusy}
                    onClick={() => void handleFreeClaim()}
                    className="w-full h-10 px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {busyAction === 'free'
                      ? 'Verificando dispositivo y creando sala…'
                      : 'Activar y crear sala gratis (1 ronda)'}
                  </button>
                )}

                <p className="text-[10px] text-stone-500 flex items-center gap-1.5 leading-snug">
                  <ShieldCheck className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                  <span>
                    Registro antifraude por huella de hardware, GPU y red
                    {trialEligibility?.shortDeviceId
                      ? ` · ID ${trialEligibility.shortDeviceId}`
                      : ''}
                    .
                  </span>
                </p>
              </section>

              {/* Paid Stripe Packages */}
              <section
                aria-label="Paquetes de salas con Stripe"
                className="space-y-3 pt-1"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-stone-900">
                    Comprar salas online (Stripe · MXN)
                  </h3>
                  <span className="text-[11px] text-stone-500">
                    Crea todas las salas que necesites
                  </span>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Paquete de rondas por sala"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                >
                  {ROOM_PACKAGE_LIST.map((pkg) => {
                    const selected = selectedPkg === pkg.id;
                    return (
                      <button
                        key={pkg.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-testid={`pkg-${pkg.id}`}
                        onClick={() => {
                          setSelectedPkg(pkg.id);
                          setPendingStripeCheckout(null);
                        }}
                        className={`text-left p-3 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                          selected
                            ? 'bg-stone-900 border-stone-900 text-stone-50 shadow-sm'
                            : 'bg-white border-stone-300/90 text-stone-900 hover:border-stone-500'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold">
                              {pkg.rounds} rondas
                            </span>
                            {pkg.recommended && (
                              <span
                                className={`text-[10px] font-semibold ${
                                  selected ? 'text-amber-300' : 'text-amber-700'
                                }`}
                              >
                                Popular
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-lg font-bold tabular-nums leading-none">
                            {formatMxn(pkg.priceMxn)}
                          </div>
                          <div
                            className={`text-[10px] mt-1 ${
                              selected ? 'text-stone-300' : 'text-stone-500'
                            }`}
                          >
                            por sala · ${(pkg.priceMxn / pkg.rounds).toFixed(0)} MXN/ronda
                          </div>
                        </div>
                        <p
                          className={`text-[11px] leading-snug ${
                            selected ? 'text-stone-300' : 'text-stone-500'
                          }`}
                        >
                          {pkg.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Quantity Selector & Order Summary */}
                <div className="rounded-xl bg-white border border-stone-200/90 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <span className="block text-xs font-semibold text-stone-900">
                        Cantidad de salas
                      </span>
                      <span className="text-[11px] text-stone-500 tabular-nums">
                        {order.quantity}{' '}
                        {order.quantity === 1 ? 'sala' : 'salas'} · {order.roundsPerRoom}{' '}
                        rondas c/u ({order.totalRoundsAcrossRooms} rondas en total)
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        aria-label="Reducir cantidad de salas"
                        data-testid="qty-decrease"
                        disabled={quantity <= 1 || isBusy}
                        onClick={() => {
                          setQuantity((q) => Math.max(1, q - 1));
                          setPendingStripeCheckout(null);
                        }}
                        className="w-8 h-8 rounded-lg border border-stone-300 bg-[#faf8f4] text-stone-800 hover:bg-stone-200/70 flex items-center justify-center cursor-pointer disabled:opacity-40"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span
                        data-testid="qty-value"
                        className="w-8 text-center font-mono text-sm font-semibold text-stone-900 tabular-nums"
                      >
                        {quantity}
                      </span>
                      <button
                        type="button"
                        aria-label="Aumentar cantidad de salas"
                        data-testid="qty-increase"
                        disabled={quantity >= MAX_ROOMS_PER_PURCHASE || isBusy}
                        onClick={() => {
                          setQuantity((q) => Math.min(MAX_ROOMS_PER_PURCHASE, q + 1));
                          setPendingStripeCheckout(null);
                        }}
                        className="w-8 h-8 rounded-lg border border-stone-300 bg-[#faf8f4] text-stone-800 hover:bg-stone-200/70 flex items-center justify-center cursor-pointer disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-stone-200/80 flex items-center justify-between text-sm">
                    <span className="font-medium text-stone-600">Total a pagar</span>
                    <span
                      data-testid="order-total-mxn"
                      className="font-bold text-stone-950 tabular-nums"
                    >
                      {formatMxn(order.totalMxn)}
                    </span>
                  </div>

                  {/* Stripe Checkout CTA or Pending Link */}
                  {pendingStripeCheckout ? (
                    <div className="space-y-2 pt-1">
                      <p className="text-[11px] text-stone-600 leading-snug">
                        Abre la ventana segura de Stripe para pagar. Al terminar,
                        regresa aquí o pulsa verificar para acreditar tus salas en{' '}
                        <span className="font-mono font-semibold text-stone-900">
                          {pendingStripeCheckout.accessCode}
                        </span>
                        .
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <a
                          href={pendingStripeCheckout.checkoutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 h-10 px-4 rounded-xl bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Abrir Stripe Checkout
                        </a>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVerifyPending()}
                          className="h-10 px-4 rounded-xl bg-white border border-stone-300 text-stone-900 text-xs font-semibold hover:bg-stone-100 transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              busyAction === 'verify' ? 'animate-spin' : ''
                            }`}
                          />
                          {busyAction === 'verify' ? 'Verificando…' : 'Ya pagué'}
                        </button>
                      </div>
                    </div>
                  ) : billingConfig.stripeConfigured ? (
                    <button
                      type="button"
                      data-testid="pay-stripe-btn"
                      disabled={isBusy}
                      onClick={() => void handleCheckout(false)}
                      className="w-full h-11 px-4 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                    >
                      <CreditCard className="w-4 h-4" />
                      {busyAction === 'checkout'
                        ? 'Preparando pago en Stripe…'
                        : `Pagar ${formatMxn(order.totalMxn)} con Stripe`}
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <button
                        type="button"
                        data-testid="pay-preview-btn"
                        disabled={isBusy}
                        onClick={() => void handleCheckout(true)}
                        className="w-full h-11 px-4 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <CreditCard className="w-4 h-4" />
                        {busyAction === 'checkout'
                          ? 'Procesando compra de prueba…'
                          : `Pagar ${formatMxn(order.totalMxn)} (prueba Stripe)`}
                      </button>
                      <p className="text-[11px] text-stone-500 leading-snug">
                        Entorno de vista previa sin{' '}
                        <code className="font-mono text-[10px] text-stone-700">
                          STRIPE_SECRET_KEY
                        </code>
                        . Al agregar tu clave de Stripe en los secretos del proyecto se
                        activará Stripe Checkout real automáticamente.
                      </p>
                    </div>
                  )}
                </div>
              </section>

              {/* Transparent Infrastructure & Database Support Note */}
              <aside
                aria-label="Por qué cobramos por las salas online"
                data-testid="roompass-support-note"
                className="rounded-xl bg-stone-100/80 border border-stone-200/90 p-3.5 flex items-start gap-2.5"
              >
                <Database className="w-4 h-4 text-stone-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-stone-900">
                    Tu compra mantiene la mesa viva
                  </p>
                  <p className="text-[11px] text-stone-600 leading-relaxed">
                    Cada pase de sala ayuda directamente a cubrir el costo de la base
                    de datos en tiempo real y los servidores que sincronizan tus
                    turnos, el chat de voz y tus salas en cualquier dispositivo. Si
                    solo quieres practicar,{' '}
                    <strong className="font-semibold text-stone-800">
                      Partida rápida contra bots siempre es gratis
                    </strong>
                    .
                  </p>
                </div>
              </aside>
            </>
          ) : (
            /* TAB 2: CREATOR ACCESS CODE & CROSS-DEVICE RECOVERY */
            <div className="space-y-4">
              {activeAccessCode && accessPass ? (
                <section
                  aria-label="Tu código de acceso activo"
                  className="rounded-xl bg-white border border-stone-900/15 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-medium text-stone-500">
                        Código de acceso de creador
                      </span>
                      <div
                        data-testid="creator-access-code-display"
                        className="font-mono text-xl font-bold tracking-[0.14em] text-stone-950 mt-0.5 tabular-nums"
                      >
                        {activeAccessCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyAccessCode}
                      className="h-9 px-3 rounded-lg bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedCode ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          Copiado
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copiar código
                        </>
                      )}
                    </button>
                  </div>

                  <p className="text-xs text-stone-600 leading-relaxed">
                    Guarda este código: te permite abrir tus salas compradas, recuperar
                    el control de anfitrión y usar tus créditos desde cualquier otro
                    navegador, celular o computadora.
                  </p>

                  <div className="pt-2.5 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600 tabular-nums">
                    <span>
                      Créditos disponibles:{' '}
                      <strong className="text-stone-900">{totalCredits}</strong> · Salas
                      vinculadas:{' '}
                      <strong className="text-stone-900">
                        {accessPass.roomCodes.length}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={onClearAccessCode}
                      className="text-xs text-stone-500 hover:text-stone-900 underline underline-offset-2 cursor-pointer"
                    >
                      Desvincular de este navegador
                    </button>
                  </div>
                </section>
              ) : (
                <div className="rounded-xl bg-white border border-stone-200 p-4 text-xs text-stone-600 leading-relaxed">
                  Aún no tienes un código de creador cargado en este navegador. Al
                  activar tu ronda gratis o comprar un paquete con Stripe recibirás uno
                  automáticamente, o puedes ingresar abajo un código que ya tengas.
                </div>
              )}

              {/* Recover existing Access Code */}
              <form
                onSubmit={(e) => void handleRecoverSubmit(e)}
                className="rounded-xl bg-white border border-stone-200/90 p-4 space-y-2.5"
              >
                <label
                  htmlFor="recover-access-code-input"
                  className="block text-xs font-semibold text-stone-900"
                >
                  Abrir salas desde otro navegador o dispositivo
                </label>
                <p className="text-[11px] text-stone-500 leading-snug">
                  Ingresa tu código de creador para sincronizar al instante todas tus
                  salas activas y créditos comprados.
                </p>
                <div className="flex flex-col sm:flex-row gap-2 pt-0.5">
                  <input
                    id="recover-access-code-input"
                    data-testid="recover-access-code-input"
                    type="text"
                    maxLength={14}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    value={codeInput}
                    onChange={(e) => {
                      setCodeInput(e.target.value.toUpperCase());
                      setErrorMsg(null);
                    }}
                    placeholder="NTE-XXXX-XXXX"
                    className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[#faf8f4] border border-stone-300 font-mono text-sm tracking-[0.12em] uppercase text-stone-900 placeholder:text-stone-400 placeholder:tracking-normal focus:outline-none focus:border-stone-900"
                  />
                  <button
                    type="submit"
                    data-testid="recover-access-code-btn"
                    disabled={isBusy}
                    className="h-10 px-4 rounded-xl bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    {busyAction === 'recover' ? 'Buscando…' : 'Cargar código'}
                  </button>
                </div>
              </form>

              {/* Recent Purchases Receipt History */}
              {accessPass && accessPass.purchases.length > 0 && (
                <section
                  aria-label="Historial de compras"
                  className="rounded-xl bg-white border border-stone-200/90 p-3.5 space-y-2"
                >
                  <h3 className="text-xs font-semibold text-stone-900">
                    Compras acreditadas ({accessPass.purchases.length})
                  </h3>
                  <ul className="divide-y divide-stone-200/70">
                    {[...accessPass.purchases].reverse().map((p) => (
                      <li
                        key={p.sessionId}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-stone-900">
                            {p.quantity} {p.quantity === 1 ? 'sala' : 'salas'} ·{' '}
                            {p.roundsPerRoom} rondas
                          </span>
                          <span className="block text-[11px] text-stone-500">
                            {p.mode === 'stripe' ? 'Stripe' : 'Prueba Stripe'} ·{' '}
                            {new Date(p.purchasedAtMs).toLocaleDateString('es-MX', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-stone-900 tabular-nums shrink-0">
                          {formatMxn(p.amountMxn)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {/* Subtle Legal Footer Links */}
          <footer className="pt-3 border-t border-stone-200/80 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] text-stone-500">
            <button
              type="button"
              data-testid="roompass-privacy-link"
              onClick={() => onOpenLegal('privacy')}
              className="hover:text-stone-900 hover:underline underline-offset-2 transition-colors cursor-pointer"
            >
              Aviso de privacidad
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              data-testid="roompass-terms-link"
              onClick={() => onOpenLegal('terms')}
              className="hover:text-stone-900 hover:underline underline-offset-2 transition-colors cursor-pointer"
            >
              Términos y condiciones
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}
