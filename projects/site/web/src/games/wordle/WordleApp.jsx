import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HelpCircle, BarChart2, Shuffle, Settings, History } from 'lucide-react';
import { Link } from 'react-router-dom';
import GamesHeader, { iconButtonStyle } from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import Board from './Board';
import Keyboard from './Keyboard';
import HowToPlayModal from './HowToPlayModal';
import StatsModal from './StatsModal';
import {
  MAX_GUESSES,
  WORD_LENGTH,
  pickAnswer,
  createGameId,
  evaluateGuess,
  getLetterStatuses,
  isValidWord,
} from './logic';
import { loadGameState, saveGameState } from './storage';
import { useWordleStats } from './useWordleStats';
import { useWordleHistory } from './useWordleHistory';
import '../games-theme.css';
import './wordle.css';

const HELP_SEEN_KEY = 'jk-games:wordle:help-seen';
const MAX_TILE_UNIT = 56;
const MIN_TILE_UNIT = 28;

// Board is 6 rows tall (row + 10% gap) and keyboard is 3 rows tall (0.93x row
// height + 10% gap); the 12px is the fixed gap between the two. Sizing off
// the measured wrapper (rather than fixed px) is what keeps everything
// on-screen without scrolling on short viewports — mobile web with browser
// chrome, or a PWA window resized smaller than a phone.
function useTileUnit() {
  const wrapperRef = useRef(null);
  const [tileUnit, setTileUnit] = useState(MAX_TILE_UNIT);

  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const compute = () => {
      const { clientWidth, clientHeight } = el;
      const byHeight = (clientHeight - 12) / 9.6;
      const byWidth = clientWidth / 5.6;
      const next = Math.floor(Math.min(byHeight, byWidth, MAX_TILE_UNIT));
      setTileUnit(Math.max(next, MIN_TILE_UNIT));
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return [wrapperRef, tileUnit];
}

function freshState(answer, gameId) {
  return {
    gameId,
    answer,
    guesses: [],
    evaluations: [],
    status: 'playing',
    gameNumber: null,
  };
}

export default function WordleApp() {
  const { theme } = useGamesSettings();
  const [tileWrapperRef, tileUnit] = useTileUnit();
  const [game, setGame] = useState(() => loadGameState() || freshState(pickAnswer(), createGameId()));
  const [currentGuess, setCurrentGuess] = useState('');
  const [animatingRow, setAnimatingRow] = useState(null);
  const [shakeRow, setShakeRow] = useState(null);
  const [toast, setToast] = useState(null);
  const helpSeen = Boolean(window.localStorage.getItem(HELP_SEEN_KEY));
  const [showHelp, setShowHelp] = useState(() => !helpSeen);
  const [showStats, setShowStats] = useState(() => helpSeen && game.status !== 'playing');
  const { stats, recordAndSync } = useWordleStats();
  const { recordGame } = useWordleHistory();
  const inputLocked = animatingRow !== null || game.status !== 'playing';
  const toastTimerRef = useRef(null);

  useEffect(() => {
    saveGameState(game);
  }, [game]);

  const showToast = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 1600);
  }, []);

  const triggerShake = useCallback((rowIndex) => {
    setShakeRow(rowIndex);
    setTimeout(() => setShakeRow(null), 350);
  }, []);

  const startNewGame = useCallback(() => {
    setGame((prev) => freshState(pickAnswer(prev.answer), createGameId()));
    setCurrentGuess('');
    setAnimatingRow(null);
    setShakeRow(null);
    setShowStats(false);
  }, []);

  const submitGuess = useCallback(() => {
    if (currentGuess.length !== WORD_LENGTH) {
      triggerShake(game.guesses.length);
      showToast('Not enough letters');
      return;
    }
    if (!isValidWord(currentGuess)) {
      triggerShake(game.guesses.length);
      showToast('Not in word list');
      return;
    }

    const evaluation = evaluateGuess(currentGuess, game.answer);
    const rowIndex = game.guesses.length;
    const nextGuesses = [...game.guesses, currentGuess];
    const nextEvaluations = [...game.evaluations, evaluation];
    const won = currentGuess.toLowerCase() === game.answer.toLowerCase();
    const lost = !won && nextGuesses.length >= MAX_GUESSES;
    const nextStatus = won ? 'won' : lost ? 'lost' : 'playing';
    const gameId = game.gameId;

    setAnimatingRow(rowIndex);
    setCurrentGuess('');
    // Commit the guess right away so Board has the letters and evaluation to
    // render for the whole flip — Tile's own per-letter timer (keyed off
    // animatingRow) is what actually staggers the color reveal, not this.
    setGame((prev) => ({ ...prev, guesses: nextGuesses, evaluations: nextEvaluations, status: nextStatus }));

    const flipDuration = (WORD_LENGTH - 1) * 250 + 350;
    setTimeout(() => {
      setAnimatingRow(null);

      if (nextStatus !== 'playing') {
        const updatedStats = recordAndSync(gameId, { won: nextStatus === 'won', guessCount: nextGuesses.length });
        recordGame({
          gameId,
          answer: game.answer,
          guesses: nextGuesses,
          evaluations: nextEvaluations,
          won: nextStatus === 'won',
          guessCount: nextGuesses.length,
          playedAt: new Date().toISOString(),
        });
        setGame((prev) => ({ ...prev, gameNumber: updatedStats.played }));
        setTimeout(() => setShowStats(true), 700);
      }
    }, flipDuration);
  }, [currentGuess, game.answer, game.gameId, game.guesses, game.evaluations, showToast, triggerShake, recordAndSync, recordGame]);

  const handleKey = useCallback(
    (key) => {
      if (inputLocked) return;
      if (key === 'enter') {
        submitGuess();
      } else if (key === 'backspace') {
        setCurrentGuess((prev) => prev.slice(0, -1));
      } else if (/^[a-z]$/.test(key)) {
        setCurrentGuess((prev) => (prev.length < WORD_LENGTH ? prev + key : prev));
      }
    },
    [inputLocked, submitGuess]
  );

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (showHelp || showStats) return;
      const key = e.key.toLowerCase();
      if (key === 'enter') {
        e.preventDefault();
        handleKey('enter');
      } else if (key === 'backspace') {
        handleKey('backspace');
      } else if (/^[a-z]$/.test(key)) {
        handleKey(key);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [handleKey, showHelp, showStats]);

  // Exclude the row currently flipping so the on-screen keyboard doesn't
  // jump to its final colors before the board has revealed them.
  const revealedGuesses = animatingRow !== null ? game.guesses.slice(0, animatingRow) : game.guesses;
  const revealedEvaluations = animatingRow !== null ? game.evaluations.slice(0, animatingRow) : game.evaluations;
  const letterStatuses = useMemo(
    () => getLetterStatuses(revealedGuesses, revealedEvaluations),
    [revealedGuesses, revealedEvaluations]
  );

  const closeHelp = useCallback(() => {
    window.localStorage.setItem(HELP_SEEN_KEY, '1');
    setShowHelp(false);
  }, []);

  return (
    // jk-game-shell sizes off 100svh (falls back to 100vh) so mobile
    // Safari's toolbars can never crop it — still scrollable (not
    // overflow-hidden) as a fallback if content ever doesn't fit, but
    // overscroll-none kills the rubber-band bounce.
    <div
      className="jk-games jk-wordle jk-game-shell flex flex-col overflow-y-auto overscroll-none"
      data-theme={theme}
    >
      <div className="shrink-0">
        <GamesHeader
          backTo="/games"
          backLabel="← Games"
          crumb="Wordle"
          right={
            <>
              <button type="button" onClick={startNewGame} aria-label="New word" style={iconButtonStyle}>
                <Shuffle size={20} />
              </button>
              <button type="button" onClick={() => setShowHelp(true)} aria-label="How to play" style={iconButtonStyle}>
                <HelpCircle size={20} />
              </button>
              <button type="button" onClick={() => setShowStats(true)} aria-label="Statistics" style={iconButtonStyle}>
                <BarChart2 size={20} />
              </button>
              <Link to="/games/wordle/history" aria-label="Past games" style={iconButtonStyle}>
                <History size={20} />
              </Link>
              <Link to="/games/profile" aria-label="Profile settings" style={iconButtonStyle}>
                <Settings size={20} />
              </Link>
            </>
          }
        />
      </div>

      <main
        className="flex-1 min-h-0 overflow-hidden px-3 pt-3"
        style={{ position: 'relative', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        {toast && (
          <div
            className="jk-wordle-toast"
            style={{
              position: 'absolute',
              top: 8,
              left: '50%',
              transform: 'translateX(-50%)',
              background: 'var(--surface-strong)',
              color: 'var(--text-on-strong)',
              fontFamily: 'var(--font-body)',
              fontWeight: 600,
              fontSize: 13,
              padding: '10px 16px',
              borderRadius: 'var(--radius-md)',
              boxShadow: 'var(--shadow-md)',
              zIndex: 50,
              whiteSpace: 'nowrap',
            }}
          >
            {toast}
          </div>
        )}

        <div
          ref={tileWrapperRef}
          className="h-full w-full flex flex-col items-center"
          style={{ gap: 12, '--tile-unit': `${tileUnit}px` }}
        >
          <div className="flex-1 min-h-0 flex items-center">
            <Board
              guesses={game.guesses}
              evaluations={game.evaluations}
              currentGuess={currentGuess}
              animatingRow={animatingRow}
              shakeRow={shakeRow}
            />
          </div>

          <Keyboard statuses={letterStatuses} onKey={handleKey} />
        </div>
      </main>

      {showHelp && <HowToPlayModal onClose={closeHelp} />}
      {showStats && (
        <StatsModal onClose={() => setShowStats(false)} stats={stats} gameState={game} onPlayAgain={startNewGame} />
      )}
    </div>
  );
}
