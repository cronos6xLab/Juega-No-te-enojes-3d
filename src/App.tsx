import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { LegalModal, type LegalTab } from './components/LegalModal';
import { PauseModal, RulesModal, VictoryModal } from './components/Modals';
import { OnboardingTour } from './components/OnboardingTour';
import { RoomLobby } from './components/RoomLobby';
import { RoomPassModal, type RoomPassModalTab } from './components/RoomPassModal';
import { TitleScreen } from './components/TitleScreen';
import {
  applyMoveInState,
  chooseBotMove,
  createGameState,
  createInitialPlayers,
  getDistinctTacticalMoves,
  rollDiceInState,
} from './game/engine';
import {
  loadOnboardingState,
  markOnboardingTourSeen,
  PLAYING_ONBOARDING_STEPS,
  saveOnboardingState,
  shouldAutoStartTour,
  TITLE_ONBOARDING_STEPS,
  type OnboardingState,
  type OnboardingTourId,
} from './game/onboarding';
import { soundEngine } from './game/sound';
import type {
  BoardArms,
  BoardFinish,
  GameRulesConfig,
  GameState,
  MarbleColorId,
} from './game/types';
import { normalizeHexColor, sanitizeRoomName } from './game/types';
import {
  checkDeviceFreeTrialEligibility,
  claimDeviceFreeTrialPass,
  consumePassCreditForRoom,
  createStripeCheckout,
  fetchAccessPass,
  fetchBillingConfig,
  unlinkRoomFromAccessPass,
  verifyAndRedeemCheckoutSession,
  type BillingConfigSnapshot,
  type DeviceTrialEligibility,
} from './net/accessPassClient';
import {
  getRoundsForTier,
  getTotalAvailableCredits,
  type AccessPassSummary,
  type PaidRoomPackageId,
  type RoomTierId,
} from './net/billing';
import { FirestoreMultiplayerClient } from './net/firestoreMultiplayer';
import {
  loadSavedAccessCode,
  loadSavedHostRooms,
  loadSavedPlayerName,
  reconcileHydratedRooms,
  removeHostRoom,
  saveAccessCode,
  saveHostRooms,
  savePlayerName,
  syncHostRoomFromState,
  type SavedHostRoom,
} from './net/hostRooms';
import { VoiceChatManager } from './net/voiceChat';
import type { VoiceStatusSnapshot } from './net/voiceChat';
import { BoardViewport } from './scene/BoardViewport';
import type { CameraPreset } from './scene/BoardViewport';

type ScreenMode = 'title' | 'lobby' | 'playing';

const INITIAL_VOICE: VoiceStatusSnapshot = {
  joined: false,
  muted: false,
  deafened: false,
  localSpeaking: false,
  error: null,
  members: [],
};

const DEFAULT_BILLING_CONFIG: BillingConfigSnapshot = {
  stripeConfigured: false,
  currency: 'MXN',
  freeTrialRounds: 1,
};

function readInitialQueryParams() {
  if (typeof window === 'undefined') {
    return {
      autostart: false,
      joinCode: '',
      checkoutSessionId: '',
      checkoutCanceled: false,
    };
  }
  const params = new URLSearchParams(window.location.search);
  return {
    autostart: params.get('autostart') === '1',
    joinCode: (params.get('room') ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6),
    checkoutSessionId: (params.get('checkout_session_id') ?? '').trim().slice(0, 128),
    checkoutCanceled: params.get('checkout_canceled') === '1',
  };
}

export default function App() {
  const initialParams = useRef(readInitialQueryParams());

  const [screen, setScreen] = useState<ScreenMode>(
    initialParams.current.autostart ? 'playing' : 'title',
  );
  const [isOnline, setIsOnline] = useState(false);
  const [playerName, setPlayerName] = useState(() =>
    loadSavedPlayerName('Jugador 1'),
  );
  const [roomNameDraft, setRoomNameDraft] = useState('');
  const [localPlayerId, setLocalPlayerId] = useState<string | null>(
    initialParams.current.autostart ? 'local-p1' : null,
  );

  const handlePlayerNameChange = useCallback((name: string) => {
    setPlayerName(name);
    savePlayerName(name);
  }, []);

  const [previewArms, setPreviewArms] = useState<BoardArms>(6);
  const [previewFinish, setPreviewFinish] = useState<BoardFinish>('birch');
  const [preferredColor, setPreferredColor] = useState<MarbleColorId>('red');
  const [preferredCustomHex, setPreferredCustomHex] = useState<string | null>(null);

  const [gameState, setGameState] = useState<GameState>(() =>
    createGameState({
      roomCode: 'LOCAL',
      targetPlayerCount: initialParams.current.autostart ? 4 : 6,
      boardArmsMode: initialParams.current.autostart ? 4 : 6,
      boardFinish: 'birch',
      status: initialParams.current.autostart ? 'playing' : 'lobby',
    }),
  );

  const [paused, setPaused] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('classic');
  const [soundMuted, setSoundMuted] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [voiceSnapshot, setVoiceSnapshot] =
    useState<VoiceStatusSnapshot>(INITIAL_VOICE);
  const [hoveredMoveId, setHoveredMoveId] = useState<string | null>(null);
  const [selectedMarbleId, setSelectedMarbleId] = useState<string | null>(null);
  const [savedRooms, setSavedRooms] = useState<SavedHostRoom[]>(() =>
    loadSavedHostRooms(),
  );
  const [deletingRoomCode, setDeletingRoomCode] = useState<string | null>(null);
  const [resyncing, setResyncing] = useState(false);

  // Payments, Creator Access Code & Device Free-Round State
  const [activeAccessCode, setActiveAccessCode] = useState<string>(() =>
    loadSavedAccessCode(),
  );
  const [accessPass, setAccessPass] = useState<AccessPassSummary | null>(null);
  const [billingConfig, setBillingConfig] = useState<BillingConfigSnapshot>(
    DEFAULT_BILLING_CONFIG,
  );
  const [trialEligibility, setTrialEligibility] =
    useState<DeviceTrialEligibility | null>(null);
  const [trialLoading, setTrialLoading] = useState(false);
  const [showRoomPassModal, setShowRoomPassModal] = useState(false);
  const [roomPassModalTab, setRoomPassModalTab] =
    useState<RoomPassModalTab>('store');
  const [billingNotice, setBillingNotice] = useState<string | null>(null);
  const [legalModalTab, setLegalModalTab] = useState<LegalTab | null>(null);
  const [onboardingState, setOnboardingState] = useState<OnboardingState>(() =>
    loadOnboardingState(),
  );
  const [activeTour, setActiveTour] = useState<OnboardingTourId | null>(null);

  const mpRef = useRef<FirestoreMultiplayerClient | null>(null);
  const voiceRef = useRef<VoiceChatManager | null>(null);
  const localBotTimerRef = useRef<number | null>(null);
  const savedRoomsRef = useRef<SavedHostRoom[]>(savedRooms);
  savedRoomsRef.current = savedRooms;
  const activeAccessCodeRef = useRef<string>(activeAccessCode);
  activeAccessCodeRef.current = activeAccessCode;
  const playerNameRef = useRef<string>(playerName);
  playerNameRef.current = playerName;
  const pendingCreditConsumptionRef = useRef<{
    accessCode: string;
    tier: RoomTierId;
  } | null>(null);

  // Reset transient move hover/selection whenever turn or roll changes
  useEffect(() => {
    setHoveredMoveId(null);
    setSelectedMarbleId(null);
  }, [
    gameState.turnPhase,
    gameState.diceRollSeq,
    gameState.currentPlayerIndex,
    gameState.lastMove?.seq,
  ]);

  // Sync document.body.dataset.state for accessibility and verification
  useEffect(() => {
    let bodyState = 'title';
    if (screen === 'title') {
      bodyState = 'title';
    } else if (screen === 'lobby') {
      bodyState = 'lobby';
    } else if (gameState.status === 'finished') {
      bodyState = 'gameover';
    } else if (paused) {
      bodyState = 'paused';
    } else {
      bodyState = 'playing';
    }
    document.body.dataset.state = bodyState;
  }, [screen, paused, gameState.status]);

  // Load Stripe config & device free-round eligibility on mount
  const refreshTrialEligibility = useCallback(async () => {
    setTrialLoading(true);
    try {
      const elig = await checkDeviceFreeTrialEligibility();
      setTrialEligibility(elig);
    } finally {
      setTrialLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchBillingConfig().then(setBillingConfig);
    void refreshTrialEligibility();
  }, [refreshTrialEligibility]);

  // Load saved Creator Access Pass from Firestore whenever activeAccessCode changes
  useEffect(() => {
    if (!activeAccessCode) {
      setAccessPass(null);
      return;
    }
    let cancelled = false;
    void fetchAccessPass(activeAccessCode)
      .then((pass) => {
        if (!cancelled && pass) {
          setAccessPass(pass);
        }
      })
      .catch(() => {
        // Ignore transient network errors
      });
    return () => {
      cancelled = true;
    };
  }, [activeAccessCode]);

  // Update 3D preview board while on Title screen
  const handlePreviewArmsChange = useCallback(
    (arms: BoardArms) => {
      setPreviewArms(arms);
      setGameState((prev) => {
        if (prev.roomCode !== 'LOCAL') return prev;
        const players = createInitialPlayers(
          arms,
          arms,
          playerName.trim() || 'Tú',
          'local-p1',
          true,
          preferredColor,
          preferredCustomHex,
        );
        return createGameState({
          roomCode: 'LOCAL',
          targetPlayerCount: arms,
          boardArmsMode: arms,
          boardFinish: prev.boardFinish,
          players,
          status: 'lobby',
        });
      });
    },
    [playerName, preferredColor, preferredCustomHex],
  );

  const handlePreviewFinishChange = useCallback((finish: BoardFinish) => {
    setPreviewFinish(finish);
    setGameState((prev) => ({ ...prev, boardFinish: finish }));
  }, []);

  const handlePreferredColorChange = useCallback(
    (color: MarbleColorId, customHex: string | null) => {
      const normalized = normalizeHexColor(customHex);
      setPreferredColor(color);
      setPreferredCustomHex(normalized);
      setGameState((prev) => {
        if (prev.roomCode !== 'LOCAL') return prev;
        const players = createInitialPlayers(
          prev.targetPlayerCount,
          prev.boardArms,
          playerName.trim() || 'Tú',
          'local-p1',
          true,
          color,
          normalized,
        );
        return createGameState({
          roomCode: 'LOCAL',
          targetPlayerCount: prev.targetPlayerCount,
          boardArmsMode: prev.boardArmsMode,
          boardFinish: prev.boardFinish,
          players,
          status: 'lobby',
        });
      });
    },
    [playerName],
  );

  // Ensure Firestore multiplayer client & voice manager are instantiated on demand
  const ensureNetwork = useCallback(() => {
    if (!mpRef.current) {
      const mp = new FirestoreMultiplayerClient();
      mpRef.current = mp;
      voiceRef.current = new VoiceChatManager(mp, setVoiceSnapshot);

      mp.onMessage((msg) => {
        if (msg.type === 'room:joined') {
          setConnecting(false);
          setRoomError(null);
          setShowRoomPassModal(false);
          setRoomNameDraft('');
          setIsOnline(true);
          setLocalPlayerId(msg.playerId);
          voiceRef.current?.setLocalPlayerId(msg.playerId);
          voiceRef.current?.setInitialRoster(msg.voiceMembers);
          setGameState(msg.state);
          setScreen(msg.state.status === 'lobby' ? 'lobby' : 'playing');
          setPaused(false);
          setSavedRooms((prev) => {
            const next = syncHostRoomFromState(prev, msg.state, msg.playerId);
            if (next !== prev) saveHostRooms(next);
            return next;
          });

          // Atomically consume the creator's room credit and link the room code to their AccessPass
          const pending = pendingCreditConsumptionRef.current;
          if (pending && msg.state.accessCode === pending.accessCode) {
            pendingCreditConsumptionRef.current = null;
            void consumePassCreditForRoom({
              accessCode: pending.accessCode,
              tier: pending.tier,
              roomCode: msg.state.roomCode,
              ownerName: playerNameRef.current,
            })
              .then((updatedPass) => {
                setAccessPass(updatedPass);
              })
              .catch(() => {
                // Keep room active; next pass fetch will reconcile
              });
          }
        } else if (msg.type === 'room:state') {
          setGameState(msg.state);
          setScreen((prev) => {
            if (prev === 'title') return prev;
            return msg.state.status === 'lobby' ? 'lobby' : 'playing';
          });
          const seatId = mp.getSeatId();
          setSavedRooms((prev) => {
            const next = syncHostRoomFromState(prev, msg.state, seatId);
            if (next !== prev) saveHostRooms(next);
            return next;
          });
        } else if (msg.type === 'room:kicked') {
          voiceRef.current?.leaveVoice();
          setConnecting(false);
          setIsOnline(false);
          setLocalPlayerId(null);
          setPaused(false);
          setShowRules(false);
          setRoomError(msg.message);
          setScreen('title');
          setGameState((prev) =>
            createGameState({
              roomCode: 'LOCAL',
              targetPlayerCount: prev.boardArms,
              boardArmsMode: prev.boardArms,
              boardFinish: prev.boardFinish,
              status: 'lobby',
            }),
          );
        } else if (msg.type === 'room:error') {
          pendingCreditConsumptionRef.current = null;
          setConnecting(false);
          setRoomError(msg.message);
        }
      });
    }
    return mpRef.current;
  }, []);

  // Hydrate saved host rooms AND cross-device AccessPass rooms from Firestore on Title screen
  const hydrateRoomsForCodes = useCallback(
    async (extraCodes: string[], passCode: string) => {
      const mergedCodes = Array.from(
        new Set([...savedRoomsRef.current.map((r) => r.roomCode), ...extraCodes]),
      );
      if (mergedCodes.length === 0) return;
      const mp = ensureNetwork();
      await mp.connect();
      const liveByCode = await mp.fetchHostRoomsStatus(mergedCodes);
      const seatId = mp.getSeatId();
      setSavedRooms((prev) => {
        const next = reconcileHydratedRooms(prev, liveByCode, seatId, passCode);
        saveHostRooms(next);
        return next;
      });
    },
    [ensureNetwork],
  );

  useEffect(() => {
    if (screen !== 'title') return;
    const passRooms = accessPass?.roomCodes ?? [];
    if (savedRoomsRef.current.length === 0 && passRooms.length === 0) return;

    let cancelled = false;
    void hydrateRoomsForCodes(passRooms, activeAccessCode).catch(() => {
      if (cancelled) return;
    });

    return () => {
      cancelled = true;
    };
  }, [screen, accessPass?.roomCodes, activeAccessCode, hydrateRoomsForCodes]);

  // Verify Stripe Checkout return (?checkout_session_id=...) automatically on boot
  useEffect(() => {
    const { checkoutSessionId, checkoutCanceled } = initialParams.current;
    if (!checkoutSessionId && !checkoutCanceled) return;

    if (typeof window !== 'undefined') {
      const cleanUrl = window.location.pathname;
      window.history.replaceState({}, '', cleanUrl);
    }

    if (checkoutCanceled && !checkoutSessionId) {
      setRoomPassModalTab('store');
      setBillingNotice(
        'Pago cancelado en Stripe. Puedes intentarlo de nuevo cuando gustes.',
      );
      setShowRoomPassModal(true);
      return;
    }

    if (checkoutSessionId) {
      setRoomPassModalTab('store');
      setShowRoomPassModal(true);
      setBillingNotice('Verificando tu pago con Stripe…');
      void verifyAndRedeemCheckoutSession(
        checkoutSessionId,
        playerNameRef.current,
      )
        .then((verified) => {
          saveAccessCode(verified.pass.accessCode);
          setActiveAccessCode(verified.pass.accessCode);
          setAccessPass(verified.pass);
          setBillingNotice(
            verified.alreadyCredited
              ? `Este pago ya estaba acreditado en tu código ${verified.pass.accessCode}.`
              : `¡Pago confirmado! Se acreditaron ${verified.quantity} ${
                  verified.quantity === 1 ? 'sala' : 'salas'
                } de ${verified.roundsPerRoom} rondas en tu código ${
                  verified.pass.accessCode
                }.`,
          );
          if (verified.roomName) {
            setRoomNameDraft(verified.roomName);
          }
          void hydrateRoomsForCodes(
            verified.pass.roomCodes,
            verified.pass.accessCode,
          );
        })
        .catch((err) => {
          setBillingNotice(null);
          setRoomError(
            err instanceof Error
              ? err.message
              : 'No se pudo verificar el pago de Stripe.',
          );
        });
    }
  }, [hydrateRoomsForCodes]);

  useEffect(() => {
    return () => {
      if (localBotTimerRef.current !== null) {
        clearTimeout(localBotTimerRef.current);
      }
      voiceRef.current?.dispose();
      mpRef.current?.disconnect();
    };
  }, []);

  // Local Quick-Play Bot automation (online rooms run bots authoritatively on host/Firestore)
  useEffect(() => {
    if (localBotTimerRef.current !== null) {
      clearTimeout(localBotTimerRef.current);
      localBotTimerRef.current = null;
    }
    if (
      isOnline ||
      screen !== 'playing' ||
      paused ||
      gameState.status !== 'playing' ||
      gameState.turnPhase === 'round_over'
    ) {
      return;
    }

    const active = gameState.players[gameState.currentPlayerIndex];
    if (!active || !active.isBot) return;

    if (gameState.turnPhase === 'waiting_roll') {
      localBotTimerRef.current = window.setTimeout(() => {
        setGameState((prev) => rollDiceInState(prev));
      }, 720);
    } else if (gameState.turnPhase === 'choosing_move') {
      localBotTimerRef.current = window.setTimeout(() => {
        setGameState((prev) => {
          const pick = chooseBotMove(prev);
          return pick ? applyMoveInState(prev, pick.id) : prev;
        });
      }, 820);
    }

    return () => {
      if (localBotTimerRef.current !== null) {
        clearTimeout(localBotTimerRef.current);
        localBotTimerRef.current = null;
      }
    };
  }, [isOnline, screen, paused, gameState]);

  // Actions
  const handleQuickPlay = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    voiceRef.current?.leaveVoice();
    mpRef.current?.disconnect();
    setIsOnline(false);
    setRoomError(null);
    const name = playerName.trim() || 'Tú';
    const targetCount = previewArms === 8 ? 4 : Math.min(4, previewArms);
    const players = createInitialPlayers(
      targetCount,
      previewArms,
      name,
      'local-p1',
      true,
      preferredColor,
      preferredCustomHex,
    );
    const fresh = createGameState({
      roomCode: 'LOCAL',
      targetPlayerCount: targetCount,
      boardArmsMode: previewArms,
      boardFinish: previewFinish,
      players,
      status: 'playing',
    });
    fresh.statusMessage = `Turno de ${name}`;
    setLocalPlayerId(fresh.players[0].id);
    setGameState(fresh);
    setPaused(false);
    setShowRules(false);
    setScreen('playing');
  }, [playerName, previewArms, previewFinish, preferredColor, preferredCustomHex]);

  const openRoomPassModal = useCallback(
    (tab: RoomPassModalTab) => {
      setBillingNotice(null);
      setRoomError(null);
      setRoomPassModalTab(tab);
      setShowRoomPassModal(true);
      void fetchBillingConfig().then(setBillingConfig);
      void refreshTrialEligibility();
      if (activeAccessCodeRef.current) {
        void fetchAccessPass(activeAccessCodeRef.current).then((pass) => {
          if (pass) setAccessPass(pass);
        });
      }
    },
    [refreshTrialEligibility],
  );

  const handleCreateRoomFromCredit = useCallback(
    async (tier: RoomTierId, overrideAccessCode?: string) => {
      const codeToUse = overrideAccessCode || activeAccessCodeRef.current;
      if (!codeToUse) {
        throw new Error('Primero activa tu ronda gratis o compra un paquete.');
      }
      setRoomError(null);
      setConnecting(true);
      pendingCreditConsumptionRef.current = {
        accessCode: codeToUse,
        tier,
      };
      try {
        const resolvedName = playerName.trim() || 'Anfitrión';
        const resolvedRoomName = sanitizeRoomName(roomNameDraft);
        const mp = ensureNetwork();
        await mp.connect();
        mp.send({
          type: 'room:create',
          playerName: resolvedName,
          roomName: resolvedRoomName,
          accessCode: codeToUse,
          roomTier: tier,
          totalRounds: getRoundsForTier(tier),
          targetPlayerCount: previewArms === 3 ? 3 : 4,
          boardArmsMode: previewArms === 3 ? 3 : 'auto',
          boardFinish: previewFinish,
          preferredColor,
          customHex: preferredCustomHex,
        });
      } catch (err) {
        pendingCreditConsumptionRef.current = null;
        setConnecting(false);
        const message =
          err instanceof Error ? err.message : 'No se pudo crear la sala online.';
        setRoomError(message);
        throw new Error(message);
      }
    },
    [
      ensureNetwork,
      playerName,
      roomNameDraft,
      previewArms,
      previewFinish,
      preferredColor,
      preferredCustomHex,
    ],
  );

  const handleClaimFreeRound = useCallback(async () => {
    const { pass } = await claimDeviceFreeTrialPass({
      existingAccessCode: activeAccessCodeRef.current,
      ownerName: playerName,
    });
    saveAccessCode(pass.accessCode);
    setActiveAccessCode(pass.accessCode);
    setAccessPass(pass);
    setTrialEligibility((prev) => ({
      eligible: false,
      reason:
        'Este dispositivo ya utilizó su única ronda gratis. Elige un paquete de rondas para crear nuevas salas.',
      shortDeviceId: prev?.shortDeviceId ?? 'LOCAL',
      hashes: prev?.hashes ?? null,
    }));
    await handleCreateRoomFromCredit('free', pass.accessCode);
  }, [playerName, handleCreateRoomFromCredit]);

  const handleVerifyStripeSession = useCallback(
    async (sessionId: string) => {
      const verified = await verifyAndRedeemCheckoutSession(
        sessionId,
        playerName,
      );
      saveAccessCode(verified.pass.accessCode);
      setActiveAccessCode(verified.pass.accessCode);
      setAccessPass(verified.pass);
      setBillingNotice(
        verified.alreadyCredited
          ? `Este pago ya estaba acreditado en tu código ${verified.pass.accessCode}.`
          : `¡Compra acreditada! ${verified.quantity} ${
              verified.quantity === 1 ? 'sala' : 'salas'
            } de ${verified.roundsPerRoom} rondas listas en tu código ${
              verified.pass.accessCode
            }.`,
      );
      await hydrateRoomsForCodes(
        verified.pass.roomCodes,
        verified.pass.accessCode,
      );
    },
    [playerName, hydrateRoomsForCodes],
  );

  const handleStartCheckout = useCallback(
    async (options: {
      packageId: PaidRoomPackageId;
      quantity: number;
      confirmPreviewSandbox?: boolean;
    }) => {
      const result = await createStripeCheckout({
        packageId: options.packageId,
        quantity: options.quantity,
        accessCode: activeAccessCodeRef.current,
        roomName: sanitizeRoomName(roomNameDraft),
        playerName,
        confirmPreviewSandbox: options.confirmPreviewSandbox,
      });

      if (result.mode === 'preview' && result.sessionId) {
        await handleVerifyStripeSession(result.sessionId);
      }
      return result;
    },
    [roomNameDraft, playerName, handleVerifyStripeSession],
  );

  const handleLoadAccessCode = useCallback(
    async (rawCode: string): Promise<boolean> => {
      const pass = await fetchAccessPass(rawCode);
      if (!pass) return false;
      saveAccessCode(pass.accessCode);
      setActiveAccessCode(pass.accessCode);
      setAccessPass(pass);
      setBillingNotice(
        `Código ${pass.accessCode} sincronizado. Tus salas activas y créditos ya aparecen en este navegador.`,
      );
      await hydrateRoomsForCodes(pass.roomCodes, pass.accessCode);
      return true;
    },
    [hydrateRoomsForCodes],
  );

  const handleClearAccessCode = useCallback(() => {
    saveAccessCode('');
    setActiveAccessCode('');
    setAccessPass(null);
    setBillingNotice(
      'Código desvinculado de este navegador. Puedes volver a ingresarlo cuando quieras.',
    );
  }, []);

  const handleJoinOnlineRoom = useCallback(
    async (code: string) => {
      setRoomError(null);
      setConnecting(true);
      try {
        const resolvedName = playerName.trim() || 'Invitado';
        const mp = ensureNetwork();
        await mp.connect();
        mp.send({
          type: 'room:join',
          roomCode: code,
          playerName: resolvedName,
          creatorAccessCode: activeAccessCodeRef.current || undefined,
        });
      } catch (err) {
        setConnecting(false);
        setRoomError(
          err instanceof Error
            ? err.message
            : 'No se pudo unir a la sala online.',
        );
      }
    },
    [ensureNetwork, playerName],
  );

  const handleDeleteSavedRoom = useCallback(
    async (code: string) => {
      setRoomError(null);
      setDeletingRoomCode(code);
      try {
        const mp = ensureNetwork();
        await mp.connect();
        const res = await mp.deleteCreatedRoom(
          code,
          activeAccessCodeRef.current || undefined,
        );
        if (!res.deleted) {
          setRoomError(res.error ?? 'No se pudo eliminar la sala.');
          return;
        }
        setSavedRooms((prev) => {
          const next = removeHostRoom(prev, code);
          saveHostRooms(next);
          return next;
        });
        if (activeAccessCodeRef.current) {
          const updatedPass = await unlinkRoomFromAccessPass(
            activeAccessCodeRef.current,
            code,
          );
          if (updatedPass) setAccessPass(updatedPass);
        }
      } catch {
        setRoomError('No se pudo eliminar la sala. Inténtalo de nuevo.');
      } finally {
        setDeletingRoomCode(null);
      }
    },
    [ensureNetwork],
  );

  const handleLeaveToTitle = useCallback(() => {
    voiceRef.current?.leaveVoice();
    if (isOnline) {
      mpRef.current?.send({ type: 'room:leave' });
    }
    setIsOnline(false);
    setLocalPlayerId(null);
    setPaused(false);
    setShowRules(false);
    setRoomError(null);
    setScreen('title');
    setGameState(
      createGameState({
        roomCode: 'LOCAL',
        targetPlayerCount: previewArms,
        boardArmsMode: previewArms,
        boardFinish: previewFinish,
        players: createInitialPlayers(
          previewArms,
          previewArms,
          playerName.trim() || 'Tú',
          'local-p1',
          true,
          preferredColor,
          preferredCustomHex,
        ),
        status: 'lobby',
      }),
    );
  }, [
    isOnline,
    previewArms,
    previewFinish,
    playerName,
    preferredColor,
    preferredCustomHex,
  ]);

  const handleUpdateLobbySettings = useCallback(
    (patch: {
      roomName?: string;
      targetPlayerCount?: number;
      boardArmsMode?: 'auto' | BoardArms;
      boardFinish?: BoardFinish;
      rules?: Partial<GameRulesConfig>;
    }) => {
      if (!isOnline) return;
      mpRef.current?.send({ type: 'room:settings', ...patch });
    },
    [isOnline],
  );

  const handlePickColor = useCallback(
    (color: MarbleColorId, customHex?: string | null) => {
      const normalized = normalizeHexColor(customHex);
      setPreferredColor(color);
      setPreferredCustomHex(normalized);
      if (!isOnline) return;
      mpRef.current?.send({
        type: 'room:pick_color',
        color,
        customHex: normalized,
      });
    },
    [isOnline],
  );

  const handleKickPlayer = useCallback(
    (playerId: string) => {
      if (!isOnline) return;
      mpRef.current?.send({ type: 'room:kick', playerId });
    },
    [isOnline],
  );

  const handleStartOnlineGame = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (!isOnline) return;
    mpRef.current?.send({ type: 'room:start' });
  }, [isOnline]);

  const handleNextRound = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    if (!isOnline) return;
    mpRef.current?.send({ type: 'room:next_round' });
  }, [isOnline]);

  const handleRestartMatch = useCallback(() => {
    setPaused(false);
    if (isOnline) {
      return;
    }
    const name = playerName.trim() || 'Tú';
    const players = createInitialPlayers(
      gameState.players.length,
      gameState.boardArms,
      name,
      'local-p1',
      true,
      preferredColor,
      preferredCustomHex,
    );
    const fresh = createGameState({
      roomCode: 'LOCAL',
      targetPlayerCount: gameState.players.length,
      boardArmsMode: gameState.boardArmsMode,
      boardFinish: gameState.boardFinish,
      rules: gameState.rules,
      players,
      status: 'playing',
    });
    fresh.statusMessage = `Turno de ${name}`;
    setLocalPlayerId(fresh.players[0].id);
    setGameState(fresh);
  }, [
    isOnline,
    gameState.players.length,
    gameState.boardArms,
    gameState.boardArmsMode,
    gameState.boardFinish,
    gameState.rules,
    playerName,
    preferredColor,
    preferredCustomHex,
  ]);

  const handleRollDice = useCallback(() => {
    if (screen !== 'playing' || paused || gameState.status !== 'playing') return;
    const active = gameState.players[gameState.currentPlayerIndex];
    if (!active || active.isBot) return;
    if (localPlayerId !== null && active.id !== localPlayerId) return;
    if (gameState.turnPhase !== 'waiting_roll') return;

    if (isOnline) {
      mpRef.current?.send({ type: 'game:roll' });
    } else {
      setGameState((prev) => rollDiceInState(prev));
    }
  }, [screen, paused, gameState, localPlayerId, isOnline]);

  const handleSelectMove = useCallback(
    (moveId: string) => {
      if (screen !== 'playing' || paused || gameState.status !== 'playing') return;
      if (isOnline) {
        mpRef.current?.send({ type: 'game:move', moveId });
      } else {
        setGameState((prev) => applyMoveInState(prev, moveId));
      }
    },
    [screen, paused, gameState.status, isOnline],
  );

  const handleCycleCamera = useCallback(() => {
    setCameraPreset((prev) =>
      prev === 'classic' ? 'top' : prev === 'top' ? 'player' : 'classic',
    );
  }, []);

  const handleToggleSound = useCallback(() => {
    const nextMuted = soundEngine.toggleMute();
    setSoundMuted(nextMuted);
  }, []);

  const handleResyncRoom = useCallback(async () => {
    if (resyncing) return;
    setResyncing(true);
    setHoveredMoveId(null);
    setSelectedMarbleId(null);
    setRoomError(null);
    try {
      if (isOnline && mpRef.current) {
        await mpRef.current.resyncActiveRoom();
      } else {
        setGameState((prev) => ({ ...prev }));
      }
    } catch {
      setRoomError('No se pudo recargar la sala. Inténtalo de nuevo.');
    } finally {
      window.setTimeout(() => setResyncing(false), 320);
    }
  }, [isOnline, resyncing]);

  // Unified Keyboard Controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showRoomPassModal || legalModalTab !== null || activeTour !== null) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (inInput) return;

      if (screen === 'title') {
        const inButton = target?.tagName === 'BUTTON';
        if (!inButton && (e.code === 'Space' || e.code === 'Enter')) {
          e.preventDefault();
          handleQuickPlay();
        }
        return;
      }

      if (screen === 'playing') {
        if (e.code === 'Escape' || e.key === 'p' || e.key === 'P') {
          e.preventDefault();
          if (showRules) {
            setShowRules(false);
          } else if (
            gameState.status !== 'finished' &&
            gameState.turnPhase !== 'round_over'
          ) {
            setPaused((p) => !p);
          }
          return;
        }
        if (
          paused ||
          showRules ||
          gameState.status === 'finished' ||
          gameState.turnPhase === 'round_over'
        ) {
          return;
        }

        if (e.code === 'Space') {
          e.preventDefault();
          handleRollDice();
        } else if (e.key === 'c' || e.key === 'C') {
          handleCycleCamera();
        } else if (e.key === 'm' || e.key === 'M') {
          handleToggleSound();
        } else if (e.key === 'h' || e.key === 'H') {
          setDockCollapsed((v) => !v);
        } else if (e.key >= '1' && e.key <= '9') {
          const idx = Number(e.key) - 1;
          const displayed = getDistinctTacticalMoves(
            gameState.validMoves,
            selectedMarbleId,
          );
          const mv = displayed[idx];
          if (mv) handleSelectMove(mv.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showRoomPassModal,
    legalModalTab,
    activeTour,
    screen,
    paused,
    showRules,
    gameState.status,
    gameState.turnPhase,
    gameState.validMoves,
    selectedMarbleId,
    handleQuickPlay,
    handleRollDice,
    handleSelectMove,
    handleCycleCamera,
    handleToggleSound,
  ]);

  const localPlayer = gameState.players.find((p) => p.id === localPlayerId);
  const isOnlineHost = isOnline && Boolean(localPlayer?.isHost);
  const canRestart = !isOnline;
  const availableCreditsCount = accessPass
    ? getTotalAvailableCredits(accessPass.credits)
    : 0;
  const showVictoryOrRoundModal =
    screen === 'playing' &&
    (gameState.status === 'finished' || gameState.turnPhase === 'round_over');
  const hasBlockingModal =
    showRoomPassModal ||
    legalModalTab !== null ||
    paused ||
    showRules ||
    showVictoryOrRoundModal;

  // Auto-trigger first-time interactive tips once per screen (suppressed on ?autostart=1 and modals)
  useEffect(() => {
    if (activeTour !== null && (activeTour !== screen || hasBlockingModal)) {
      setActiveTour(null);
      return;
    }
    if (screen !== 'title' && screen !== 'playing') return;
    if (activeTour !== null) return;

    const shouldStart = shouldAutoStartTour({
      tourId: screen,
      state: onboardingState,
      autostartSuppressed: initialParams.current.autostart,
      hasBlockingModal,
    });
    if (!shouldStart) return;

    const timer = window.setTimeout(() => {
      if (screen === 'playing') {
        setDockCollapsed(false);
      }
      setActiveTour(screen);
    }, 450);

    return () => window.clearTimeout(timer);
  }, [screen, onboardingState, hasBlockingModal, activeTour]);

  const handleFinishTour = useCallback(() => {
    if (!activeTour) return;
    setOnboardingState((prev) => {
      const next = markOnboardingTourSeen(prev, activeTour);
      saveOnboardingState(next);
      return next;
    });
    setActiveTour(null);
  }, [activeTour]);

  const handleReplayTitleTips = useCallback(() => {
    setActiveTour('title');
  }, []);

  const handleReplayPlayingTips = useCallback(() => {
    setPaused(false);
    setDockCollapsed(false);
    setActiveTour('playing');
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden">
      {/* Dedicated Isolated Full-Viewport 3D WebGL Scene */}
      <BoardViewport
        gameState={gameState}
        localPlayerId={localPlayerId}
        cameraPreset={cameraPreset}
        isTitleScreen={screen === 'title'}
        hasSidePanel={screen === 'title' || screen === 'lobby'}
        hoveredMoveId={hoveredMoveId}
        selectedMarbleId={selectedMarbleId}
        onHoverMove={setHoveredMoveId}
        onSelectMarble={setSelectedMarbleId}
        onRollDice={handleRollDice}
        onSelectMove={handleSelectMove}
      />

      {/* Screen Overlay Layer */}
      {screen === 'title' && (
        <TitleScreen
          playerName={playerName}
          onPlayerNameChange={handlePlayerNameChange}
          roomNameDraft={roomNameDraft}
          onRoomNameDraftChange={setRoomNameDraft}
          initialJoinCode={initialParams.current.joinCode}
          previewArms={previewArms}
          previewFinish={previewFinish}
          preferredColor={preferredColor}
          preferredCustomHex={preferredCustomHex}
          onPreviewArmsChange={handlePreviewArmsChange}
          onPreviewFinishChange={handlePreviewFinishChange}
          onPreferredColorChange={handlePreferredColorChange}
          onQuickPlay={handleQuickPlay}
          onCreateOnlineRoom={() => openRoomPassModal('store')}
          onOpenAccessCodeModal={() => openRoomPassModal('code')}
          onJoinOnlineRoom={handleJoinOnlineRoom}
          activeAccessCode={activeAccessCode}
          availableCreditsCount={availableCreditsCount}
          freeTrialEligible={trialEligibility?.eligible ?? null}
          savedRooms={savedRooms}
          deletingRoomCode={deletingRoomCode}
          onDeleteSavedRoom={handleDeleteSavedRoom}
          errorMessage={roomError}
          connecting={connecting}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
          onReplayTips={handleReplayTitleTips}
        />
      )}

      {screen === 'lobby' && (
        <RoomLobby
          gameState={gameState}
          localPlayerId={localPlayerId}
          voice={voiceSnapshot}
          onUpdateSettings={handleUpdateLobbySettings}
          onPickColor={handlePickColor}
          onKickPlayer={handleKickPlayer}
          onStartGame={handleStartOnlineGame}
          onLeaveRoom={handleLeaveToTitle}
          onJoinVoice={() => voiceRef.current?.joinVoice()}
          onLeaveVoice={() => voiceRef.current?.leaveVoice()}
          onToggleMute={() => voiceRef.current?.toggleMute()}
          onToggleDeafen={() => voiceRef.current?.toggleDeafen()}
          resyncing={resyncing}
          onResyncRoom={handleResyncRoom}
        />
      )}

      {screen === 'playing' && (
        <GameHud
          gameState={gameState}
          localPlayerId={localPlayerId}
          isOnline={isOnline}
          cameraPreset={cameraPreset}
          soundMuted={soundMuted}
          voice={voiceSnapshot}
          dockCollapsed={dockCollapsed}
          hoveredMoveId={hoveredMoveId}
          selectedMarbleId={selectedMarbleId}
          onHoverMove={setHoveredMoveId}
          onSelectMarble={setSelectedMarbleId}
          onToggleDock={() => setDockCollapsed((v) => !v)}
          onRollDice={handleRollDice}
          onSelectMove={handleSelectMove}
          onCycleCamera={handleCycleCamera}
          onToggleSound={handleToggleSound}
          onOpenRules={() => setShowRules(true)}
          onOpenPause={() => setPaused(true)}
          onJoinVoice={() => voiceRef.current?.joinVoice()}
          onLeaveVoice={() => voiceRef.current?.leaveVoice()}
          onToggleVoiceMute={() => voiceRef.current?.toggleMute()}
          onToggleVoiceDeafen={() => voiceRef.current?.toggleDeafen()}
          onKickPlayer={handleKickPlayer}
          resyncing={resyncing}
          onResyncRoom={handleResyncRoom}
        />
      )}

      {screen === 'playing' &&
        paused &&
        gameState.status !== 'finished' &&
        gameState.turnPhase !== 'round_over' && (
          <PauseModal
            onResume={() => setPaused(false)}
            onRestart={handleRestartMatch}
            onReplayTips={handleReplayPlayingTips}
            onReturnTitle={handleLeaveToTitle}
            canRestart={canRestart}
            isOnlineHost={isOnlineHost}
          />
        )}

      {showRules && <RulesModal onClose={() => setShowRules(false)} />}

      {showVictoryOrRoundModal && (
        <VictoryModal
          gameState={gameState}
          isOnline={isOnline}
          isHost={isOnlineHost}
          canRestart={canRestart}
          onPlayAgain={handleRestartMatch}
          onNextRound={handleNextRound}
          onOpenStore={() => {
            handleLeaveToTitle();
            openRoomPassModal('store');
          }}
          onReturnTitle={handleLeaveToTitle}
        />
      )}

      {showRoomPassModal && (
        <RoomPassModal
          initialTab={roomPassModalTab}
          playerName={playerName}
          roomNameDraft={roomNameDraft}
          onRoomNameDraftChange={setRoomNameDraft}
          activeAccessCode={activeAccessCode}
          accessPass={accessPass}
          billingConfig={billingConfig}
          trialEligibility={trialEligibility}
          trialLoading={trialLoading}
          connecting={connecting}
          noticeMessage={billingNotice}
          onClose={() => setShowRoomPassModal(false)}
          onClaimFreeRound={handleClaimFreeRound}
          onStartCheckout={handleStartCheckout}
          onVerifyStripeSession={handleVerifyStripeSession}
          onCreateRoomFromCredit={(tier) => handleCreateRoomFromCredit(tier)}
          onLoadAccessCode={handleLoadAccessCode}
          onClearAccessCode={handleClearAccessCode}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
        />
      )}

      {/* Contextual First-Time Interactive Tips Popovers */}
      <OnboardingTour
        steps={
          activeTour === 'playing'
            ? PLAYING_ONBOARDING_STEPS
            : TITLE_ONBOARDING_STEPS
        }
        active={activeTour !== null && !hasBlockingModal}
        onComplete={handleFinishTour}
        onSkip={handleFinishTour}
      />

      {/* Privacy Policy & Terms Modal */}
      {legalModalTab && (
        <LegalModal
          initialTab={legalModalTab}
          onClose={() => setLegalModalTab(null)}
        />
      )}
    </main>
  );
}
