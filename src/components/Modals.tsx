import { Lightbulb, RotateCcw, Trophy, X } from 'lucide-react';
import type { GameState } from '../game/types';
import { MARBLE_PALETTE, resolvePlayerPalette } from '../game/types';

export function PauseModal({
  onResume,
  onRestart,
  onReplayTips,
  onReturnTitle,
  canRestart,
  isOnlineHost = false,
}: {
  onResume: () => void;
  onRestart: () => void;
  onReplayTips?: () => void;
  onReturnTitle: () => void;
  canRestart: boolean;
  isOnlineHost?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-30 bg-stone-950/40 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-title"
        className="w-full max-w-sm bg-[#faf8f4] border border-stone-900/15 rounded-2xl shadow-xl p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <h2
            id="pause-title"
            className="text-xl font-bold text-stone-900"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Partida en pausa
          </h2>
          <button
            type="button"
            onClick={onResume}
            aria-label="Cerrar pausa"
            className="w-8 h-8 rounded-lg hover:bg-stone-200/70 flex items-center justify-center text-stone-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="w-full h-11 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 transition-colors cursor-pointer"
          >
            Continuar partida
          </button>
          {canRestart && (
            <button
              type="button"
              onClick={onRestart}
              className="w-full h-11 rounded-xl bg-white border border-stone-300 text-stone-900 text-sm font-semibold hover:bg-stone-100 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reiniciar partida
            </button>
          )}
          {onReplayTips && (
            <button
              type="button"
              data-testid="pause-replay-tips-btn"
              onClick={onReplayTips}
              className="w-full h-11 rounded-xl bg-white border border-stone-300 text-stone-900 text-sm font-semibold hover:bg-stone-100 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lightbulb className="w-4 h-4 text-amber-700" />
              Ver tips de controles
            </button>
          )}
          <button
            type="button"
            onClick={onReturnTitle}
            className="w-full h-11 rounded-xl bg-transparent border border-stone-300/80 text-stone-700 text-sm font-medium hover:bg-stone-200/60 transition-colors cursor-pointer"
          >
            Volver al inicio
          </button>
          {isOnlineHost && (
            <p className="text-[11px] text-center text-stone-500 leading-snug pt-0.5">
              Tu sala seguirá guardada en Mis salas para volver cuando quieras.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function RulesModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-30 bg-stone-950/40 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rules-title"
        className="w-full max-w-lg max-h-[86vh] overflow-y-auto thin-scroll bg-[#faf8f4] border border-stone-900/15 rounded-2xl shadow-xl p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2
            id="rules-title"
            className="text-xl font-bold text-stone-900"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Reglas de No te Enojes
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar reglas"
            className="w-8 h-8 rounded-lg hover:bg-stone-200/70 flex items-center justify-center text-stone-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="space-y-3 text-sm text-stone-700 leading-relaxed">
          <li>
            <strong className="text-stone-900">01. Objetivo:</strong> Lleva tus{' '}
            <strong className="text-stone-900">5 canicas</strong> desde tu base,
            avanza hacia la derecha (sentido antihorario) alrededor del tablero
            y acomódalas dentro de tu carril de Meta.
          </li>
          <li>
            <strong className="text-stone-900">02. Salida por la derecha (1 o 6):</strong>{' '}
            Para sacar una canica de casa a tu casilla de salida (anillo de tu
            color a la derecha) debes tirar{' '}
            <strong className="text-stone-900">1</strong> o{' '}
            <strong className="text-stone-900">6</strong> con el dado de tu
            color. Sacar <strong className="text-stone-900">6</strong> otorga un
            turno extra (tres 6 seguidos ceden el turno).
          </li>
          <li>
            <strong className="text-stone-900">03. Bloqueo propio y comidas:</strong>{' '}
            Nunca puedes saltar sobre canicas de tu{' '}
            <strong className="text-stone-900">propio color</strong> ni caer en
            su misma casilla. Al caer exactamente sobre un rival, su canica
            regresa a su base (las salidas protegen a su dueño y comer da turno
            extra).
          </li>
          <li>
            <strong className="text-stone-900">04. Atajo del Centro (solo con 1):</strong>{' '}
            Estando parado en cualquier esquina interior (anillo dorado), solo
            puedes entrar al <strong className="text-stone-900">Centro</strong>{' '}
            sacando <strong className="text-stone-900">1</strong>. Para salir
            del Centro también debes sacar{' '}
            <strong className="text-stone-900">1</strong>, pudiendo saltar
            directo a tu esquina rumbo a Meta (o a otra esquina interior).
          </li>
          <li>
            <strong className="text-stone-900">05. Llegada exacta:</strong>{' '}
            Para entrar a los 5 espacios de tu Meta necesitas cuenta exacta, sin
            saltar tus propias canicas en el camino ni dentro de Meta.
          </li>
        </ol>

        <div className="pt-2 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-5 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 transition-colors cursor-pointer"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}

export function VictoryModal({
  gameState,
  isOnline = false,
  isHost = false,
  canRestart,
  onPlayAgain,
  onNextRound,
  onOpenStore,
  onReturnTitle,
}: {
  gameState: GameState;
  isOnline?: boolean;
  isHost?: boolean;
  canRestart: boolean;
  onPlayAgain: () => void;
  onNextRound?: () => void;
  onOpenStore?: () => void;
  onReturnTitle: () => void;
}) {
  const totalRounds = gameState.totalRounds ?? 1;
  const currentRound = gameState.currentRound ?? 1;
  const roundWinners = gameState.roundWinners ?? [];
  const isRoundOver =
    gameState.status === 'playing' &&
    gameState.turnPhase === 'round_over' &&
    currentRound < totalRounds;
  const remainingRounds = Math.max(0, totalRounds - currentRound);

  // Tally cumulative round wins across the room series
  const winsByPlayerId = new Map<string, number>();
  for (const rw of roundWinners) {
    winsByPlayerId.set(rw.winnerId, (winsByPlayerId.get(rw.winnerId) ?? 0) + 1);
  }

  const winner = gameState.players.find((p) => p.id === gameState.winnerId);
  const winnerPalette = winner
    ? resolvePlayerPalette(winner)
    : MARBLE_PALETTE.yellow;

  const sorted = [...gameState.players].sort((a, b) => {
    if (!isRoundOver && totalRounds > 1) {
      const wDiff = (winsByPlayerId.get(b.id) ?? 0) - (winsByPlayerId.get(a.id) ?? 0);
      if (wDiff !== 0) return wDiff;
    }
    if (a.id === gameState.winnerId) return -1;
    if (b.id === gameState.winnerId) return 1;
    if (b.finishedCount !== a.finishedCount) {
      return b.finishedCount - a.finishedCount;
    }
    return b.captures - a.captures;
  });

  const seriesChampion =
    !isRoundOver && totalRounds > 1 ? sorted[0] ?? winner : winner;
  const headerPalette = seriesChampion
    ? resolvePlayerPalette(seriesChampion)
    : winnerPalette;

  return (
    <div className="fixed inset-0 z-30 bg-stone-950/45 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="victory-title"
        className="w-full max-w-md max-h-[88dvh] overflow-y-auto thin-scroll bg-[#faf8f4] border border-stone-900/15 rounded-2xl shadow-xl p-6 space-y-5"
      >
        <div className="flex items-center gap-3.5">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center border border-stone-900/15 shrink-0"
            style={{
              backgroundColor: headerPalette.hex,
              color: headerPalette.textOnColor,
            }}
          >
            <Trophy className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-stone-500 tabular-nums">
              {isRoundOver
                ? `Ronda ${currentRound} de ${totalRounds} completada · Quedan ${remainingRounds}`
                : totalRounds > 1
                  ? `Sala completada · ${totalRounds}/${totalRounds} rondas`
                  : `Partida finalizada · ${gameState.turnCount} turnos`}
            </p>
            <h2
              id="victory-title"
              className="text-2xl font-bold text-stone-900 leading-tight truncate"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {isRoundOver
                ? `¡Ganó ${winner?.name ?? 'Jugador'}!`
                : totalRounds > 1
                  ? `Campeón: ${seriesChampion?.name ?? 'Jugador'}`
                  : `¡Ganó ${winner?.name ?? 'Jugador'}!`}
            </h2>
          </div>
        </div>

        <div className="border-t border-stone-200 pt-3">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-stone-500 border-b border-stone-200">
                <th className="text-left font-medium py-1.5">Jugador</th>
                {totalRounds > 1 && (
                  <th className="text-right font-medium py-1.5">Rondas</th>
                )}
                <th className="text-right font-medium py-1.5">En meta</th>
                <th className="text-right font-medium py-1.5">Comidas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200/70">
              {sorted.map((p) => {
                const pal = resolvePlayerPalette(p);
                const wins = winsByPlayerId.get(p.id) ?? 0;
                return (
                  <tr key={p.id}>
                    <td className="py-2 flex items-center gap-2 font-medium text-stone-900">
                      <span
                        className="w-3 h-3 rounded-full border border-stone-900/20 shrink-0"
                        style={{ backgroundColor: pal.hex }}
                      />
                      <span className="truncate">{p.name}</span>
                    </td>
                    {totalRounds > 1 && (
                      <td className="py-2 text-right font-mono font-semibold tabular-nums text-stone-900">
                        {wins}
                      </td>
                    )}
                    <td className="py-2 text-right font-mono tabular-nums text-stone-700">
                      {p.finishedCount}/5
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-stone-700">
                      {p.captures}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {totalRounds > 1 && roundWinners.length > 0 && (
          <div className="border-t border-stone-200 pt-3 space-y-1">
            <p className="text-[11px] font-semibold text-stone-500">
              Historial de rondas
            </p>
            <p className="text-xs text-stone-700 leading-relaxed tabular-nums">
              {roundWinners.map((rw, idx) => (
                <span key={rw.round}>
                  {idx > 0 ? ' · ' : ''}
                  <strong className="text-stone-900">R{rw.round}:</strong>{' '}
                  {rw.winnerName}
                </span>
              ))}
            </p>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          {isRoundOver ? (
            isHost && onNextRound ? (
              <button
                type="button"
                data-testid="next-round-btn"
                onClick={onNextRound}
                className="flex-1 h-11 px-4 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                Iniciar Ronda {currentRound + 1} de {totalRounds}
              </button>
            ) : (
              <p className="flex-1 text-center text-xs font-medium text-stone-500 py-3">
                Esperando a que el anfitrión inicie la Ronda {currentRound + 1}…
              </p>
            )
          ) : isOnline ? (
            onOpenStore ? (
              <button
                type="button"
                data-testid="victory-buy-room-btn"
                onClick={onOpenStore}
                className="flex-1 h-11 px-4 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                Crear / comprar nueva sala
              </button>
            ) : null
          ) : (
            canRestart && (
              <button
                type="button"
                data-start="true"
                onClick={onPlayAgain}
                className="flex-1 h-11 px-4 rounded-xl bg-stone-900 text-white text-sm font-semibold hover:bg-stone-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                Jugar de nuevo
              </button>
            )
          )}
          <button
            type="button"
            onClick={onReturnTitle}
            className="flex-1 h-11 px-4 rounded-xl bg-white border border-stone-300 text-stone-900 text-sm font-semibold hover:bg-stone-100 transition-colors cursor-pointer whitespace-nowrap"
          >
            Salir al inicio
          </button>
        </div>
      </div>
    </div>
  );
}
