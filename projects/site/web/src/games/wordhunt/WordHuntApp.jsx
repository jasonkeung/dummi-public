import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle, History, Settings, Shuffle } from 'lucide-react';
import GamesHeader, { iconButtonStyle } from '../GamesHeader';
import { useGamesSettings } from '../GamesSettingsContext';
import Board from './Board';
import HowToPlayModal from './HowToPlayModal';
import GameOverModal from './GameOverModal';
import {
  GRID_SIZE,
  ROUND_SECONDS,
  MIN_WORD_LENGTH,
  generateBoard,
  isValidWord,
  scoreForWord,
  pathToWord,
  createGameId,
} from './logic';
import { useWordHuntStats } from './useWordHuntStats';
import { useWordHuntHistory } from './useWordHuntHistory';
import '../games-theme.css';
import './wordhunt.css';

const HELP_SEEN_KEY = 'jk-games:wordhunt:help-seen';

// Sizes the board's square wrapper off whichever of width/height is smaller,
// so the grid always fits without scrolling regardless of viewport shape.
function useSquareSize() {
  const wrapperRef = useRef(null);
  const [boardSize, setBoardSize] = useState(320);

  useLayoutEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const compute = () => {
      const { clientWidth, clientHeight } = el;
      setBoardSize(Math.max(160, Math.floor(Math.min(clientWidth, clientHeight))));
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return [wrapperRef, boardSize];
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function freshRound() {
  return {
    gameId: createGameId(),
    board: generateBoard(GRID_SIZE),
    foundWords: [],
    score: 0,
    timeLeft: ROUND_SECONDS,
    status: 'playing',
  };
}

export default function WordHuntApp() {
  const { theme } = useGamesSettings();
  const [boardWrapperRef, boardSize] = useSquareSize();
  const [round, setRound] = useState(freshRound);
  const [currentWord, setCurrentWord] = useState('');
  const [toast, setToast] = useState(null);
  const { stats, recordAndSync } = useWordHuntStats();
  const { recordGame } = useWordHuntHistory();
  const [roundResult, setRoundResult] = useState(null); // { isNewBest, previousBest } once recorded
  const helpSeen = Boolean(window.localStorage.getItem(HELP_SEEN_KEY));
  const [showHelp, setShowHelp] = useState(() => !helpSeen);

  const foundSetRef = useRef(new Set());
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 900);
  }, []);

  const startNewRound = useCallback(() => {
    foundSetRef.current = new Set();
    setRound(freshRound());
    setCurrentWord('');
    setRoundResult(null);
  }, []);

  // Countdown timer; only runs while the round is in progress.
  useEffect(() => {
    if (round.status !== 'playing') return undefined;
    const interval = setInterval(() => {
      setRound((prev) => {
        if (prev.status !== 'playing') return prev;
        const nextTime = prev.timeLeft - 1;
        if (nextTime <= 0) return { ...prev, timeLeft: 0, status: 'over' };
        return { ...prev, timeLeft: nextTime };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [round.status]);

  // Fires once when the round transitions to "over": records the score
  // against all-time stats, saves the full round to history (both synced to
  // the backend when signed in, local-only otherwise), and captures whether
  // it's a new best.
  useEffect(() => {
    if (round.status !== 'over' || roundResult) return;
    const previousBest = stats.bestScore;
    recordAndSync({ score: round.score, foundWords: round.foundWords });
    recordGame({
      gameId: round.gameId,
      letters: round.board.letters,
      gridSize: GRID_SIZE,
      score: round.score,
      foundWords: round.foundWords.map(({ word, score }) => ({ word, score })),
      playedAt: new Date().toISOString(),
    });
    setRoundResult({ isNewBest: round.score > previousBest && round.score > 0, previousBest });
  }, [round.status, round.gameId, round.score, round.foundWords, round.board, roundResult, stats.bestScore, recordAndSync, recordGame]);

  const handleSubmit = useCallback(
    (path) => {
      if (round.status !== 'playing') return 'invalid';
      const word = pathToWord(round.board.letters, path);
      if (word.length < MIN_WORD_LENGTH) return 'invalid';
      if (foundSetRef.current.has(word)) {
        showToast(`Already found "${word.toUpperCase()}"`);
        return 'duplicate';
      }
      if (!isValidWord(word)) {
        return 'invalid';
      }
      const wordScore = scoreForWord(word);
      foundSetRef.current.add(word);
      showToast(`+${wordScore}`);
      setRound((prev) => ({
        ...prev,
        foundWords: [...prev.foundWords, { word, score: wordScore, path }],
        score: prev.score + wordScore,
      }));
      return 'valid';
    },
    [round.status, round.board, showToast]
  );

  const handlePathChange = useCallback(
    (path) => {
      setCurrentWord(path.length > 0 ? pathToWord(round.board.letters, path) : '');
    },
    [round.board]
  );

  const closeHelp = useCallback(() => {
    window.localStorage.setItem(HELP_SEEN_KEY, '1');
    setShowHelp(false);
  }, []);

  const missedWords =
    round.status === 'over' ? [...round.board.words.keys()].filter((w) => !foundSetRef.current.has(w)) : [];

  const lowOnTime = round.timeLeft <= 10 && round.status === 'playing';

  return (
    // jk-game-shell sizes off 100svh (falls back to 100vh) so mobile Safari's
    // toolbars can never crop it — still scrollable as a fallback, but
    // overscroll-none kills the rubber-band bounce.
    <div className="jk-games jk-wordhunt jk-game-shell flex flex-col overflow-y-auto overscroll-none" data-theme={theme}>
      <div className="shrink-0">
        <GamesHeader
          backTo="/games"
          backLabel="← Games"
          crumb="Word Hunt"
          right={
            <>
              <button type="button" onClick={startNewRound} aria-label="New board" style={iconButtonStyle}>
                <Shuffle size={20} />
              </button>
              <button type="button" onClick={() => setShowHelp(true)} aria-label="How to play" style={iconButtonStyle}>
                <HelpCircle size={20} />
              </button>
              <Link to="/games/wordhunt/history" aria-label="Past games" style={iconButtonStyle}>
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
        className="flex-1 min-h-0 overflow-hidden px-3 pt-3 flex flex-col items-center"
        style={{ position: 'relative', paddingBottom: 'max(12px, env(safe-area-inset-bottom))', gap: 10 }}
      >
        {toast && <div className="jk-wordhunt-toast">{toast}</div>}

        <div className="jk-wordhunt-statbar">
          <div className="jk-wordhunt-stat">
            <p className="jk-label">Time</p>
            <p className={`jk-wordhunt-stat-value${lowOnTime ? ' jk-wordhunt-stat-value--danger' : ''}`}>
              {formatTime(round.timeLeft)}
            </p>
          </div>
          <div className="jk-wordhunt-stat jk-wordhunt-stat--current">
            <p className="jk-wordhunt-current-word">{currentWord.toUpperCase()}</p>
          </div>
          <div className="jk-wordhunt-stat jk-wordhunt-stat--right">
            <p className="jk-label">Score</p>
            <p className="jk-wordhunt-stat-value">{round.score.toLocaleString()}</p>
          </div>
        </div>

        <div ref={boardWrapperRef} className="flex-1 min-h-0 w-full flex items-center justify-center">
          <div style={{ width: boardSize, height: boardSize }}>
            <Board
              letters={round.board.letters}
              size={GRID_SIZE}
              onSubmit={handleSubmit}
              onPathChange={handlePathChange}
              disabled={round.status !== 'playing'}
            />
          </div>
        </div>

        <div className="jk-wordhunt-found-strip">
          {round.foundWords.length === 0 ? (
            <span className="jk-label">// drag across letters to spell a word</span>
          ) : (
            [...round.foundWords].reverse().map((w, i) => (
              <span key={`${w.word}-${i}`} className="jk-wordhunt-found-chip">
                {w.word.toUpperCase()}
              </span>
            ))
          )}
        </div>
      </main>

      {showHelp && <HowToPlayModal onClose={closeHelp} />}
      {round.status === 'over' && roundResult && !roundResult.dismissed && (
        <GameOverModal
          score={round.score}
          foundWords={round.foundWords}
          missedWords={missedWords}
          isNewBest={roundResult.isNewBest}
          bestScore={stats.bestScore}
          onPlayAgain={startNewRound}
          onClose={() => setRoundResult((prev) => (prev ? { ...prev, dismissed: true } : prev))}
        />
      )}
    </div>
  );
}
