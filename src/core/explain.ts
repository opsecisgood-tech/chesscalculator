/**
 * Turns an engine move into plain-language reasons.
 *
 * The engine only says *what* is best. These heuristics look at the board
 * before and after the move (captures, exchanges, forks, pins, threats made and
 * threats parried, king safety, development, pawns) and at the engine's lines
 * (the expected reply, the follow-up, how much worse the alternatives are) to
 * say *why*.
 */
import { Chess, type Move, type Square } from 'chess.js';
import {
  NAME,
  SIDE,
  VALUE,
  attacksFrom,
  fileIsOpen,
  fileOf,
  formatLine,
  isEndgame,
  isPassedPawn,
  joinList,
  lineTargets,
  materialBalance,
  nullMove,
  other,
  parseUci,
  pvToSan,
  rankOf,
  seeCapture,
  winningCaptures,
  type Threat,
} from './chessutil';
import { formatScore, scoreValue, verdict, winPercent, type Score, toWhite } from './evaluation';

export type ReasonKind =
  | 'mate'
  | 'material'
  | 'tactic'
  | 'threat'
  | 'defense'
  | 'king'
  | 'development'
  | 'pawn'
  | 'activity'
  | 'plan'
  | 'compare';

export interface Reason {
  kind: ReasonKind;
  /** A full sentence, starting with a verb ("Wins the knight on c6."). */
  text: string;
}

export interface Explanation {
  san: string;
  reasons: Reason[];
  /** Formatted principal variation, e.g. "14. Nf3 Nc6 15. Bb5". */
  line: string;
  /** Verdict after the move, e.g. "White is clearly better". */
  verdict: string;
}

export interface Alternative {
  uci: string;
  score: Score;
}

export interface ExplainInput {
  fen: string;
  uci: string;
  /** Principal variation starting with `uci`. */
  pv?: string[];
  /** Score of the move from the mover's point of view. */
  score?: Score;
  /** The engine's best move and its score, when `uci` is not the engine's choice. */
  engineBest?: Alternative;
  /** Other candidate moves with scores (mover's point of view), best first. */
  alternatives?: Alternative[];
  /** The move that led to `fen`, for spotting recaptures. */
  lastMove?: { to: string; captured?: string };
}

const CENTER = new Set<Square>(['d4', 'e4', 'd5', 'e5']);

function findMove(chess: Chess, uci: string): Move | null {
  const { from, to, promotion } = parseUci(uci);
  return (
    chess
      .moves({ verbose: true })
      .find((m) => m.from === from && m.to === to && (!promotion || m.promotion === promotion)) ?? null
  );
}

function pawnsWorth(n: number): string {
  if (n >= 8) return 'the queen';
  if (n >= 4.5) return "a rook's worth of material";
  if (n >= 2.5) return "a piece's worth of material";
  if (n >= 1.5) return 'two pawns’ worth of material';
  return 'a pawn';
}

function describeGain(captured: Move['captured'], gain: number, moverPiece: Move['piece']): string {
  if (!captured) return pawnsWorth(gain);
  const cv = VALUE[captured];
  if (captured === 'p' && gain >= 0.9 && gain < 1.5) return 'a pawn';
  if (gain >= cv - 0.01) return `the ${NAME[captured]}`;
  if (captured === 'r' && (moverPiece === 'n' || moverPiece === 'b') && gain >= 1.5) return 'the exchange (rook for minor piece)';
  return pawnsWorth(gain);
}

function threatKey(t: Threat) {
  return t.mate ? `mate:${t.move.san}` : `${t.move.to}:${t.move.captured}`;
}

/** Explains why `uci` is a good (or the engine's) move in `fen`. */
export function explainMove(input: ExplainInput): Explanation {
  const { fen, uci } = input;
  const before = new Chess(fen);
  const me = before.turn();
  const opp = other(me);
  const move = findMove(before, uci);
  const pv = input.pv?.length ? input.pv : [uci];
  const pvSan = pvToSan(fen, pv, 10);
  const line = formatLine(fen, pvSan);
  const scoreVerdict = input.score ? verdict(toWhite(input.score, me)) : '';
  if (!move) return { san: uci, reasons: [], line, verdict: scoreVerdict };

  const after = new Chess(fen);
  after.move(move);
  const reasons: Reason[] = [];
  const add = (kind: ReasonKind, text: string) => reasons.push({ kind, text });
  const piece = NAME[move.piece];
  const capturedName = move.captured ? NAME[move.captured] : '';

  // 1. Mate.
  if (after.isCheckmate()) {
    add('mate', 'Delivers checkmate. The game is over.');
    return { san: move.san, reasons, line, verdict: `${SIDE[me]} wins` };
  }
  if (after.isStalemate()) {
    add('mate', 'Stalemates the opponent, so the game ends in a draw.');
  }
  if (input.score?.mate !== undefined && input.score.mate > 0) {
    const n = input.score.mate;
    add('mate', n === 1 ? 'Sets up mate on the next move.' : `Forces checkmate in ${n} moves, whatever ${SIDE[opp]} does.`);
  }

  // 2. Getting out of check.
  if (before.inCheck()) {
    if (move.piece === 'k') add('king', `Steps the king out of check${move.captured ? ` by taking the ${capturedName}` : ''}.`);
    else if (move.captured && before.attackers(before.findPiece({ type: 'k', color: me })[0], opp).includes(move.to))
      add('defense', `Gets out of check by capturing the checking ${capturedName}.`);
    else add('defense', `Blocks the check with the ${piece}.`);
  }

  // 3. Material: captures and promotions.
  const see = move.captured ? seeCapture(fen, move) : 0;
  if (move.captured) {
    const defended = before.attackers(move.to, opp).length > 0;
    const recapture = input.lastMove?.to === move.to && !!input.lastMove.captured;
    if (recapture && see >= -0.5) {
      add('material', `Recaptures on ${move.to}, restoring the material balance.`);
    } else if (see >= 0.9) {
      const what = describeGain(move.captured, see, move.piece);
      add(
        'material',
        defended
          ? `Wins ${what}: ${SIDE[opp]} can’t safely take back on ${move.to}.`
          : `Takes the undefended ${capturedName} on ${move.to}, winning ${what === `the ${capturedName}` || what === 'a pawn' ? 'it for free' : what}.`,
      );
    } else if (see > -0.9) {
      if (move.captured === move.piece) {
        const ahead = materialBalance(before, me) >= 2;
        add(
          'material',
          `Trades ${NAME[move.piece]}s${ahead ? ', and trading pieces helps the side that is ahead in material' : ''}.`,
        );
      } else {
        add('material', `Exchanges on ${move.to} (${piece} for ${capturedName}), keeping material even.`);
      }
    }
  }
  if (move.promotion) {
    add('material', `Promotes the pawn to ${move.promotion === 'q' ? 'a queen' : `a ${NAME[move.promotion]}`}.`);
  }

  // 4. Sacrifices: material deliberately left en prise. Only claimed with an
  // engine line to back it up, since a static count can't see the follow-up.
  const oppCaptures = after.isGameOver() ? [] : winningCaptures(after, 1);
  const worstLoss = oppCaptures.filter((t) => !t.mate)[0];
  const net = (move.captured ? VALUE[move.captured] : 0) - (worstLoss?.gain ?? 0);
  const moverWin = input.score ? winPercent(input.score) : 50;
  if (worstLoss && net <= -0.9 && moverWin >= 35 && input.pv && input.pv.length >= 2) {
    const lost = worstLoss.move.captured!;
    const target = worstLoss.move.to;
    const accepts = parseUci(pv[1]).to === target;
    const what = lost === 'p' ? `the pawn on ${target}` : `the ${NAME[lost]} on ${target}`;
    let text: string;
    if (accepts && pvSan[2]) {
      text = `Sacrifices ${what}: after ${pvSan[1]} the engine continues ${pvSan[2]}, and the activity is worth more than the material.`;
    } else if (accepts) {
      text = `Gives up ${what}, and the engine judges the position worth it.`;
    } else {
      text = `Leaves ${what} hanging on purpose: taking it with ${worstLoss.move.san} backfires, according to the engine.`;
    }
    add('tactic', text);
  }

  // 5. Checks.
  const oppKing = after.findPiece({ type: 'k', color: opp })[0];
  let gaveCheck = false;
  if (after.inCheck() && oppKing) {
    gaveCheck = true;
    const checkers = after.attackers(oppKing, me);
    if (checkers.length >= 2) add('tactic', 'Gives a double check, so the king has to move.');
    else if (!checkers.includes(move.to)) {
      const c = after.get(checkers[0]);
      add('tactic', `Gives a discovered check with the ${c ? NAME[c.type] : 'piece'} on ${checkers[0]}.`);
    } else add('tactic', `Gives check, so ${SIDE[opp]} must spend the next move dealing with it.`);
  }

  // 6. Forks.
  const movedValue = move.promotion ? VALUE[move.promotion] : VALUE[move.piece] || 100;
  const moverIsSafe = !oppCaptures.some((t) => !t.mate && t.move.to === move.to);
  if (moverIsSafe) {
    const hit = attacksFrom(after, move.to)
      .map((s) => ({ s, p: after.get(s) }))
      .filter(({ s, p }) => {
        if (!p || p.color !== opp) return false;
        if (p.type === 'k') return true;
        if (VALUE[p.type] > movedValue) return true;
        return VALUE[p.type] >= 3 && !after.isAttacked(s, opp);
      });
    if (hit.length >= 2) {
      const names = hit.map(({ s, p }) => (p!.type === 'k' ? 'the king' : `the ${NAME[p!.type]} on ${s}`));
      add('tactic', `Forks ${joinList(names)}: the ${move.promotion ? NAME[move.promotion] : piece} attacks them all at once, so something will fall.`);
    }
  }

  // 7. Pins and skewers by the moved piece.
  for (const { front, back } of lineTargets(after, move.to)) {
    const f = after.get(front)!;
    const b = after.get(back)!;
    if (f.type === 'k') continue; // that is just check
    if (VALUE[f.type] < 3) continue; // pinning a pawn rarely matters
    if (b.type === 'k') {
      add('tactic', `Pins the ${NAME[f.type]} on ${front} to the king, so it cannot move.`);
      break;
    }
    if (VALUE[b.type] > VALUE[f.type] && VALUE[b.type] >= 5) {
      add('tactic', `Pins the ${NAME[f.type]} on ${front} against the ${NAME[b.type]} behind it.`);
      break;
    }
    if (VALUE[f.type] > VALUE[b.type] && VALUE[f.type] >= 5 && VALUE[b.type] >= 3 && !after.isAttacked(back, opp)) {
      add('tactic', `Skewers the ${NAME[f.type]} on ${front}: once it moves, the ${NAME[b.type]} behind it is exposed.`);
      break;
    }
  }

  // 8. Discovered attacks (non-check) by other pieces.
  const discoveredTargets = new Set<Square>();
  if (!gaveCheck) {
    const discovered: string[] = [];
    for (const row of after.board()) {
      for (const p of row) {
        if (!p || p.color !== me || !['b', 'r', 'q'].includes(p.type) || p.square === move.to) continue;
        const nowHits = attacksFrom(after, p.square).filter((s) => {
          const t = after.get(s);
          return t && t.color === opp && VALUE[t.type] >= 3 && VALUE[t.type] > VALUE[p.type] - 0.5;
        });
        const beforeHits = new Set(attacksFrom(before, p.square));
        for (const s of nowHits) {
          if (!beforeHits.has(s)) {
            discovered.push(`the ${NAME[p.type]} now hits the ${NAME[after.get(s)!.type]} on ${s}`);
            discoveredTargets.add(s);
          }
        }
      }
    }
    if (discovered.length) add('tactic', `Opens a line: ${discovered[0]}.`);
  }

  // 9. New threats (what we would play if it were our move again).
  const nullAfter = nullMove(after.fen());
  if (nullAfter && !after.isGameOver()) {
    const ours = winningCaptures(nullAfter, 2);
    const existing = new Set(winningCaptures(before, 2).map(threatKey));
    const mateThreat = ours.find((t) => t.mate);
    if (mateThreat) add('threat', `Threatens ${mateThreat.move.san}, checkmate.`);
    else {
      const fresh = ours.find((t) => !existing.has(threatKey(t)) && t.move.to !== move.to && !discoveredTargets.has(t.move.to));
      if (fresh && !reasons.some((r) => r.text.startsWith('Forks') && r.text.includes(fresh.move.to))) {
        add('threat', `Threatens to win ${describeGain(fresh.move.captured, fresh.gain, fresh.move.piece)} with ${fresh.move.san}.`);
      }
    }
  }

  // 10. Threats parried.
  // Skipped after a check: the opponent's captures vanish only because they must answer it.
  const nullBefore = before.inCheck() || gaveCheck ? null : nullMove(fen);
  if (nullBefore) {
    const theirs = winningCaptures(nullBefore, 1);
    const remaining = oppCaptures;
    const mateBefore = theirs.find((t) => t.mate);
    const mateAfter = remaining.find((t) => t.mate);
    if (mateBefore && !mateAfter) {
      add('defense', `Stops the threat of ${mateBefore.move.san}, which would be checkmate.`);
    } else {
      const top = theirs.find((t) => !t.mate);
      const topAfter = remaining.find((t) => !t.mate);
      if (top && (!topAfter || topAfter.gain < top.gain - 0.5)) {
        const target = top.move.captured ? NAME[top.move.captured] : 'piece';
        if (move.from === top.move.to) {
          add('defense', `Moves the attacked ${target} to safety.`);
        } else if (move.captured && move.to === top.move.from) {
          // Capturing the attacker is already described above.
        } else if (after.isAttacked(top.move.to, me) && !before.isAttacked(top.move.to, me)) {
          add('defense', `Protects the ${target} on ${top.move.to}, which was under attack.`);
        } else {
          add('defense', `Deals with the threat to the ${target} on ${top.move.to}.`);
        }
      }
    }
  }

  // 11. King safety.
  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    add(
      'king',
      `Castles ${move.isKingsideCastle() ? 'kingside' : 'queenside'}: the king gets to safety and the rook joins the game.`,
    );
  } else if (move.piece === 'k' && !before.inCheck()) {
    if (isEndgame(after)) {
      const dist = (s: Square) => Math.max(Math.abs(fileOf(s) - 3.5), Math.abs(rankOf(s) - 3.5));
      if (dist(move.to) < dist(move.from)) add('king', 'Brings the king toward the center. In the endgame the king is a strong piece.');
    }
  }

  // 12. Development and activity.
  const opening = before.moveNumber() <= 14;
  const homeRank = me === 'w' ? 0 : 7;
  if ((move.piece === 'n' || move.piece === 'b') && rankOf(move.from) === homeRank && opening) {
    const center = attacksFrom(after, move.to).filter((s) => CENTER.has(s));
    add(
      'development',
      `Develops the ${piece}${center.length ? `, where it controls ${joinList(center)}` : ''}.`,
    );
  }
  if (move.piece === 'r' && fileOf(move.from) !== fileOf(move.to)) {
    const state = fileIsOpen(after, fileOf(move.to));
    if (state !== 'closed') add('activity', `Puts the rook on the ${state === 'open' ? 'open' : 'half-open'} ${move.to[0]}-file.`);
  }
  const seventh = me === 'w' ? 6 : 1;
  if ((move.piece === 'r' || move.piece === 'q') && rankOf(move.to) === seventh && rankOf(move.from) !== seventh) {
    add('activity', `Invades ${SIDE[opp]}'s second rank, where pawns and the king are exposed.`);
  }

  // 13. Pawns.
  if (move.piece === 'p' && !move.promotion) {
    const toRank = rankOf(move.to);
    const opened = openedLines(before, after, me);
    if (isPassedPawn(after, move.to)) {
      const left = me === 'w' ? 7 - toRank : toRank;
      add('pawn', `Pushes the passed pawn: it is ${left === 1 ? 'one step' : `${left} steps`} from promoting.`);
    } else if (CENTER.has(move.to) && opening) {
      add('pawn', `Claims space in the center${opened.length ? ` and opens lines for ${joinList(opened)}` : ''}.`);
    } else if (opened.length && opening && !discoveredTargets.size) {
      add('development', `Opens lines for ${joinList(opened)}, getting ready to develop.`);
    }
  }

  // 14. Fallback: a quiet move. Say what the piece gains.
  if (!reasons.length) {
    const was = attacksFrom(before, move.from).length;
    const now = attacksFrom(after, move.to).length;
    if (move.piece !== 'p' && move.piece !== 'k' && now > was) {
      add('activity', `Improves the ${piece}: on ${move.to} it covers ${now} squares instead of ${was}.`);
    } else if (move.piece === 'p') {
      add('pawn', quietPawnReason(before, after, move, me));
    } else {
      add('activity', `Regroups the ${piece}. There is nothing urgent, so this improves the setup.`);
    }
  }

  // 15. The expected reply and the idea behind the move.
  if (pvSan.length >= 3 && !reasons.some((r) => r.kind === 'mate')) {
    add('plan', `If ${SIDE[opp]} replies ${pvSan[1]}, the idea is ${pvSan[2]}.`);
  } else if (pvSan.length === 2) {
    add('plan', `${SIDE[opp]}'s best reply is ${pvSan[1]}.`);
  }

  // 16. How it compares with the alternatives.
  const cmp = compareText(fen, input);
  if (cmp) add('compare', cmp);

  return { san: move.san, reasons, line, verdict: scoreVerdict };
}

/** Says what a quiet pawn move does: takes squares from enemy pieces, makes luft, or gains space. */
function quietPawnReason(before: Chess, after: Chess, move: Move, me: 'w' | 'b'): string {
  const opp = other(me);
  // Squares the pawn now covers that an enemy knight or bishop wanted.
  const covered = attacksFrom(after, move.to);
  const passBoard = nullMove(before.fen());
  if (passBoard) {
    for (const m of passBoard.moves({ verbose: true })) {
      if ((m.piece === 'n' || m.piece === 'b') && covered.includes(m.to) && !m.captured) {
        return `Takes the ${m.to} square away from ${SIDE[opp]}'s ${NAME[m.piece]}.`;
      }
    }
  }
  const king = after.findPiece({ type: 'k', color: me })[0];
  if (king && Math.abs(fileOf(king) - fileOf(move.from)) <= 1 && Math.abs(rankOf(king) - rankOf(move.from)) <= 1) {
    return 'Gives the king a little breathing room, so back-rank checks are no longer a worry.';
  }
  const side = fileOf(move.to) <= 2 ? 'on the queenside' : fileOf(move.to) >= 5 ? 'on the kingside' : 'in the center';
  return `Gains space ${side} and prepares the next plan.`;
}

/** Bishops and queen whose mobility clearly grows after a pawn move. */
function openedLines(before: Chess, after: Chess, me: 'w' | 'b'): string[] {
  const out: string[] = [];
  for (const row of after.board()) {
    for (const p of row) {
      if (!p || p.color !== me || (p.type !== 'b' && p.type !== 'q')) continue;
      const gain = attacksFrom(after, p.square).length - attacksFrom(before, p.square).length;
      if (gain >= 2) out.push(p.type === 'q' ? 'the queen' : `the bishop on ${p.square}`);
    }
  }
  return out;
}

function sanOf(fen: string, uci: string): string {
  return pvToSan(fen, [uci], 1)[0] ?? uci;
}

function pawns(cp: number): string {
  const p = Math.abs(cp) / 100;
  return p >= 10 ? 'far' : `${p.toFixed(1)} pawns`;
}

function compareText(fen: string, input: ExplainInput): string | null {
  const score = input.score;
  if (!score) return null;
  if (input.engineBest && input.engineBest.uci !== input.uci) {
    const bestSan = sanOf(fen, input.engineBest.uci);
    const diff = scoreValue(input.engineBest.score) - scoreValue(score);
    if (Math.abs(scoreValue(input.engineBest.score)) > 50000 || Math.abs(scoreValue(score)) > 50000) {
      return `The engine's top choice is ${bestSan} (${formatScore(input.engineBest.score)}). This move is easier to find and still ${formatScore(score)}.`;
    }
    if (diff < 15) return `The engine rates it about as highly as its top choice, ${bestSan}.`;
    return `The engine's top choice is ${bestSan}, about ${pawns(diff)} stronger. This move is easier to find and keeps the position ${winPercent(score) >= 45 ? 'healthy' : 'playable'}.`;
  }
  const alt = input.alternatives?.find((a) => a.uci !== input.uci);
  if (!alt) return new Chess(fen).moves().length === 1 ? 'It is the only legal move.' : null;
  const altSan = sanOf(fen, alt.uci);
  const gap = winPercent(score) - winPercent(alt.score);
  const diff = scoreValue(score) - scoreValue(alt.score);
  if (gap >= 20 && winPercent(alt.score) < 40) return `It is the only good move. The next best, ${altSan}, would give the advantage away.`;
  if (gap >= 8) return `Clearly better than the alternatives. The next best, ${altSan}, is ${diff > 50000 ? 'much' : `about ${pawns(diff)}`} worse.`;
  if (diff <= 12) return `${altSan} is about as good, so this is a slight preference.`;
  return `Slightly better than ${altSan}, the next best choice.`;
}

/**
 * What the opponent's reply does, e.g. "Qxg2, which takes the pawn on g2 and
 * threatens to win the rook with Qxh1+". Used to explain why a move was a mistake.
 */
export function describeReply(fen: string, uci: string, score?: Score): string {
  const e = explainMove({ fen, uci, score });
  const useful = e.reasons.filter((r) => r.kind !== 'plan' && r.kind !== 'compare');
  if (!useful.length) return e.san;
  const rank = (r: Reason) => {
    if (r.kind === 'mate') return 0;
    if (r.kind === 'tactic' && /^(Forks|Pins|Skewers|Opens a line|Gives a double|Gives a discovered)/.test(r.text)) return 1;
    if (r.kind === 'material' && !/^(Trades|Exchanges|Recaptures)/.test(r.text)) return 2;
    if (r.kind === 'threat') return 3;
    return 5;
  };
  const sorted = [...useful].sort((a, b) => rank(a) - rank(b));
  const clause = (r: Reason) => {
    const t = r.text.replace(/\.$/, '');
    return t.charAt(0).toLowerCase() + t.slice(1);
  };
  const first = sorted[0];
  const second = sorted.find((r) => r !== first && rank(r) <= 3 && rank(r) !== rank(first));
  return `${e.san}, which ${clause(first)}${second ? `, and ${clause(second)}` : ''}`;
}
