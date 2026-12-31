import { useEffect, useState } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';

export type LegalTab = 'privacy' | 'terms';

interface LegalModalProps {
  initialTab: LegalTab;
  onClose: () => void;
}

export function LegalModal({ initialTab, onClose }: LegalModalProps) {
  const [tab, setTab] = useState<LegalTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/45 flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-modal-title"
        data-testid="legal-modal"
        className="w-full max-w-[560px] max-h-[88dvh] flex flex-col bg-[#faf8f4] border border-stone-900/15 rounded-2xl shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3.5 border-b border-stone-200/90 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="legal-modal-title"
              className="text-xl font-bold text-stone-900 leading-tight"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {tab === 'privacy' ? 'Aviso de privacidad' : 'Términos y condiciones'}
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              No te Enojes 3D · Última actualización: diciembre 2026
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-xl border border-stone-300 bg-white text-stone-600 hover:text-stone-950 hover:bg-stone-100 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Switcher */}
        <div className="px-5 pt-3 shrink-0">
          <div
            role="tablist"
            aria-label="Documentos legales"
            className="grid grid-cols-2 gap-1 p-1 bg-stone-200/75 rounded-xl"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'privacy'}
              data-testid="legal-tab-privacy"
              onClick={() => setTab('privacy')}
              className={`h-9 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                tab === 'privacy'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Aviso de privacidad</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'terms'}
              data-testid="legal-tab-terms"
              onClick={() => setTab('terms')}
              className={`h-9 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                tab === 'terms'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Términos</span>
              <span className="hidden sm:inline">Términos y condiciones</span>
            </button>
          </div>
        </div>

        {/* Scrollable Legal Content */}
        <div className="flex-1 overflow-y-auto thin-scroll px-5 py-4 space-y-4 text-xs sm:text-[13px] text-stone-700 leading-relaxed">
          {tab === 'privacy' ? (
            <>
              <p className="text-stone-600">
                En <strong>No te Enojes 3D</strong> valoramos tu privacidad. Este juego está
                diseñado para jugarse sin crear cuentas ni solicitar correo electrónico,
                teléfono o datos personales sensibles.
              </p>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  1. Información que almacenamos
                </h3>
                <p>
                  Guardamos únicamente los datos mínimos necesarios para operar las salas
                  multijugador en tiempo real en nuestra base de datos (Firebase Firestore):
                  el alias que eliges para la mesa, el estado del tablero y las rondas, tu
                  código de creador (<span className="font-mono">NTE-XXXX-XXXX</span>) y el
                  saldo o historial de paquetes acreditados a ese código. En tu navegador
                  guardamos localmente preferencias de color, tablero y si ya viste la guía
                  inicial.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  2. Pagos procesados por Stripe
                </h3>
                <p>
                  Todos los cobros en pesos mexicanos (MXN) se realizan directamente en la
                  pasarela segura de <strong>Stripe</strong>. No recibimos, procesamos ni
                  almacenamos números de tarjeta, CVV ni datos bancarios en nuestros
                  servidores; solo recibimos la confirmación del pago para acreditar tus
                  salas.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  3. Control antifraude de la ronda gratuita
                </h3>
                <p>
                  Para garantizar que la primera ronda gratuita sea equitativa (una sola vez
                  por dispositivo), generamos identificadores criptográficos irreversibles
                  (hash SHA-256) a partir de características técnicas del dispositivo (GPU,
                  pantalla, audio y red). Estos hashes no permiten reconstruir tu identidad y
                  se usan exclusivamente para validar la elegibilidad de la ronda de prueba.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  4. Chat de voz en salas online
                </h3>
                <p>
                  El chat de voz es opcional y requiere tu permiso expreso de micrófono. El
                  audio viaja en tiempo real entre participantes mediante conexión WebRTC y
                  nunca se graba ni se guarda en servidores.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  5. Control y eliminación de tus datos
                </h3>
                <p>
                  Puedes eliminar en cualquier momento tus salas activas desde la sección{' '}
                  <strong>Mis salas</strong>, desvincular tu código de creador del navegador
                  o borrar el almacenamiento local desde la configuración de tu navegador.
                </p>
              </section>
            </>
          ) : (
            <>
              <p className="text-stone-600">
                Al acceder y jugar en <strong>No te Enojes 3D</strong>, aceptas las
                siguientes condiciones de uso aplicables tanto al modo gratuito contra bots
                como a las salas multijugador online.
              </p>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  1. Modalidades y destino de los pagos
                </h3>
                <p>
                  El modo <strong>Partida rápida contra bots</strong> es gratuito y no
                  requiere pago. Las salas multijugador online ofrecen una única ronda
                  gratuita de prueba por dispositivo y paquetes de pago en MXN:{' '}
                  <strong>3 rondas ($18 MXN)</strong>, <strong>6 rondas ($30 MXN)</strong> y{' '}
                  <strong>15 rondas ($60 MXN)</strong> por sala. Los ingresos por estos pases
                  se destinan a cubrir los costos de base de datos en tiempo real, servidores
                  y mantenimiento para mantener el juego disponible.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  2. Código de creador y acceso entre dispositivos
                </h3>
                <p>
                  Al activar una sala o comprar paquetes recibirás un código único con formato{' '}
                  <span className="font-mono">NTE-XXXX-XXXX</span>. Este código te permite
                  consultar tus salas, recuperar el control de anfitrión y usar tus créditos
                  disponibles desde cualquier navegador o dispositivo. Eres responsable de
                  resguardarlo; no lo compartas en espacios públicos si no deseas que terceros
                  utilicen tus créditos o administren tus salas.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  3. Uso justo de la ronda gratuita
                </h3>
                <p>
                  La ronda gratuita está limitada estrictamente a una sola ocasión por
                  dispositivo físico. Cualquier intento automatizado o deliberado de eludir
                  esta verificación podrá resultar en el bloqueo de la prueba gratuita.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  4. Créditos digitales y reembolsos
                </h3>
                <p>
                  Las salas adquiridas son bienes digitales de entrega inmediata procesados
                  mediante Stripe. Una vez que un crédito ha sido utilizado para crear y
                  jugar una sala, no es reembolsable, salvo en caso de error técnico
                  comprobable en el cobro o falta de acreditación del paquete adquirido.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="text-xs font-semibold text-stone-950">
                  5. Convivencia y disponibilidad del servicio
                </h3>
                <p>
                  Los participantes deben mantener un ambiente respetuoso en nombres de sala,
                  alias y chat de voz. El anfitrión puede retirar a cualquier invitado de su
                  sala en cualquier momento. Nos esforzamos por mantener la plataforma activa
                  de forma continua, aunque pueden presentarse interrupciones breves por
                  mantenimiento o fallas de red ajenas al servicio.
                </p>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-stone-200/90 flex items-center justify-end shrink-0 bg-[#faf8f4]">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-xl bg-stone-900 text-white text-xs font-semibold hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}
