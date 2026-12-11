/**
 * The coach: a friendly opponent for people new to chess.
 *
 * It picks its own moves at a beginner-friendly strength (it really does leave
 * pieces hanging at the lowest levels, so there is something to find), and it
 * says in plain words what a move did, what went wrong, what would have been
 * better and what to watch out for next. Everything here is board logic on top
 * of the engine lines the app already has: no network, no cost.
 */
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import type { EngineLine } from '../engine/engine';
import type { Grade } from './classify';
import { NAME, VALUE, nullMove, other, parseUci, seeCapture, turnOf, winningCaptures, type Threat } from './chessutil';
import { lineScore, winPercent } from './evaluation';
import type { Outcome } from './result';

/* ================= the coach's own moves ================= */

export interface BotLevel {
  name: string;
  blurb: string;
  /** Candidate moves the engine reports for the pick. */
  multipv: number;
  /** Chance of a completely random legal move. */
  random: number;
  /** Biggest loss (win-percent points) the coach will accept from its move. */
  maxLoss: number;
  /** Softmax temperature in win-percent points: higher means weaker moves get picked more. */
  temperature: number;
  /** Pull towards captures and checks, like a real beginner. */
  greed: number;
  /** Chance of overlooking its own mate in one. */
  missMate: number;
}

export const BOT_LEVELS: BotLevel[] = [
  {
    name: 'Brand new',
    blurb: 'Makes lots of mistakes. Great for your first games.',
    multipv: 8,
    random: 0.2,
    maxLoss: 70,
    temperature: 30,
    greed: 1.6,
    missMate: 0.5,
  },
  {
    name: 'Beginner',
    blurb: 'Still leaves pieces hanging now and then.',
    multipv: 8,
    random: 0.07,
    maxLoss: 45,
    temperature: 16,
    greed: 1.5,
    missMate: 0.25,
  },
  {
    name: 'Learning',
    blurb: 'Knows the basics but slips up sometimes.',
    multipv: 6,
    random: 0.02,
    maxLoss: 25,
    temperature: 9,
    greed: 1.3,
    missMate: 0.08,
  },
  {
    name: 'Casual',
    blurb: 'A fair game for someone who knows the rules well.',
    multipv: 5,
    random: 0,
    maxLoss: 12,
    temperature: 5,
    greed: 1.1,
    missMate: 0,
  },
  {
    name: 'Tough',
    blurb: 'Plays solid chess. Bring your best!',
    multipv: 4,
    random: 0,
    maxLoss: 5,
    temperature: 2,
    greed: 1,
    missMate: 0,
  },
];

export function botLevel(i: number): BotLevel {
  return BOT_LEVELS[Math.max(0, Math.min(BOT_LEVELS.length - 1, Math.round(i) || 0))];
}

const uciOf = (m: Move) => m.from + m.to + (m.promotion ?? '');

function findMove(chess: Chess, uci: string): Move | null {
  const { from, to, promotion } = parseUci(uci);
  return (
    chess
      .moves({ verbose: true })
      .find((m) => m.from === from && m.to === to && (!promotion || m.promotion === promotion)) ?? null
  );
}

/**
 * The coach's move. Picks among the engine's candidates, weaker ones more often
 * at lower levels, sometimes a random move, and sometimes misses its own mate.
 */
export function pickBotMove(fen: string, lines: EngineLine[], level: BotLevel, rand: () => number = Math.random): string | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  const legal = chess.moves({ verbose: true });
  if (!legal.length) return null;
  const mate = legal.find((m) => m.san.endsWith('#'));
  if (mate && rand() >= level.missMate) return uciOf(mate);
  const byUci = new Map(legal.map((m) => [uciOf(m), m]));
  const usable = lines.filter((l) => l.pv[0] && byUci.has(l.pv[0]));
  if (!usable.length || rand() < level.random) {
    const pool = legal.filter((m) => !m.promotion || m.promotion === 'q');
    return uciOf(pool[Math.floor(rand() * pool.length)] ?? legal[0]);
  }
  const bestWin = winPercent(lineScore(usable[0]));
  const weights = usable.map((l, i) => {
    const loss = Math.max(0, bestWin - winPercent(lineScore(l)));
    if (i > 0 && (loss > level.maxLoss || level.temperature <= 0)) return 0;
    let w = level.temperature > 0 ? Math.exp(-loss / level.temperature) : 1;
    const m = byUci.get(l.pv[0])!;
    if (m.captured || m.san.includes('+')) w *= level.greed;
    return w;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let u = rand() * total;
  for (let i = 0; i < usable.length; i++) {
    if (!weights[i]) continue;
    u -= weights[i];
    if (u <= 0) return usable[i].pv[0];
  }
  return usable[0].pv[0];
}

/* ================= words ================= */

type Who = 'you' | 'me';
const own = (who: Who) => (who === 'you' ? 'your' : 'my');
const their = (who: Who) => (who === 'you' ? 'my' : 'your');

function orList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

/** "moved my knight to f6", "took your pawn on e4 with my bishop", "castled". */
export function actionPhrase(m: Move, who: Who): string {
  if (m.isKingsideCastle() || m.isQueensideCastle()) return 'castled (that tucks the king away safely and brings a rook out)';
  if (m.promotion) {
    const took = m.captured ? `took ${their(who)} ${NAME[m.captured]} and ` : '';
    return `${took}turned ${own(who)} pawn into a ${NAME[m.promotion]}`;
  }
  if (m.isEnPassant()) {
    return `took ${their(who)} pawn "en passant" (a pawn that jumps two squares can be taken as if it had moved one)`;
  }
  if (m.captured) return `took ${their(who)} ${NAME[m.captured]} on ${m.to} with ${own(who)} ${NAME[m.piece]}`;
  return `moved ${own(who)} ${NAME[m.piece]} to ${m.to}`;
}

/** Captures that win material, and mates in one, that `side` could play if it were their move. */
export function threatsBy(fen: string, side: Color): Threat[] {
  const chess = turnOf(fen) === side ? new Chess(fen) : nullMove(fen);
  if (!chess) return [];
  return winningCaptures(chess, 1);
}

/* ================= why a move is good ================= */

export type WhyKind =
  | 'mate'
  | 'promote'
  | 'win'
  | 'trade'
  | 'guard'
  | 'save'
  | 'castle'
  | 'check'
  | 'attack'
  | 'develop'
  | 'center'
  | 'other';

export interface Why {
  kind: WhyKind;
  /** A full sentence starting with "It" ("It wins my knight for free."), or '' when there is nothing simple to say. */
  text: string;
}

const CENTER = new Set<string>(['d4', 'e4', 'd5', 'e5']);

/**
 * The main point of a move, in a beginner's words. `who` is whose move it is:
 * 'you' talks to the player about their move, 'me' is the coach's own move.
 */
export function simpleWhy(fen: string, uci: string, who: Who = 'you'): Why {
  // Asked again and again for the same move (notes, narration, hints, chat): remember recent answers.
  const key = `${fen}|${uci}|${who}`;
  const hit = WHY.get(key);
  if (hit) return { ...hit };
  const why = findWhy(fen, uci, who);
  WHY.set(key, why);
  if (WHY.size > 300) WHY.delete(WHY.keys().next().value!);
  return { ...why };
}

const WHY = new Map<string, Why>();

function findWhy(fen: string, uci: string, who: Who): Why {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return { kind: 'other', text: '' };
  }
  const m = findMove(chess, uci);
  if (!m) return { kind: 'other', text: '' };
  const me = chess.turn();
  const opp = other(me);
  const after = new Chess(m.after);
  if (after.isCheckmate()) return { kind: 'mate', text: "It's checkmate!" };
  if (m.promotion) return { kind: 'promote', text: `It turns ${own(who)} pawn into a ${NAME[m.promotion]}.` };
  if (m.captured) {
    const gain = seeCapture(fen, m);
    const cv = m.isEnPassant() ? 1 : VALUE[m.captured];
    if (gain >= cv - 0.01 && gain >= 1) return { kind: 'win', text: `It wins ${their(who)} ${NAME[m.captured]} for free.` };
    if (gain >= 1) return { kind: 'win', text: `It wins material: ${their(who)} ${NAME[m.captured]} is worth more than ${own(who)} ${NAME[m.piece]}.` };
    if (gain >= 0) {
      const what = m.piece === m.captured ? `${NAME[m.piece]}s` : 'pieces';
      return { kind: 'trade', text: `It trades ${what} evenly.` };
    }
  }
  if (chess.inCheck()) {
    return { kind: 'save', text: m.piece === 'k' ? `It moves ${own(who)} king out of check.` : 'It blocks the check.' };
  }
  // Threats the other side had before this move, and whether they are gone after it.
  const before = threatsBy(fen, opp);
  const afterThreats = threatsBy(m.after, opp);
  if (before.some((t) => t.mate) && !afterThreats.some((t) => t.mate)) {
    return { kind: 'guard', text: `It stops ${their(who)} checkmate threat.` };
  }
  const danger = before.find((t) => !t.mate && t.gain >= 2);
  if (danger) {
    const victimNow = danger.move.to === m.from ? m.to : danger.move.to;
    const stillBad = afterThreats.some((t) => !t.mate && t.gain >= 2 && t.move.to === victimNow);
    if (!stillBad) {
      const piece = NAME[danger.move.captured!];
      return danger.move.to === m.from
        ? { kind: 'save', text: `It moves ${own(who)} ${piece} out of danger.` }
        : { kind: 'save', text: `It keeps ${own(who)} ${piece} on ${danger.move.to} safe.` };
    }
  }
  if (m.isKingsideCastle() || m.isQueensideCastle()) return { kind: 'castle', text: `It tucks ${own(who)} king away safely.` };
  // Something the move newly attacks: a capture (or mate) for next turn that isn't there now.
  const now = threatsBy(fen, me);
  const newThreat = threatsBy(m.after, me).find(
    (t) => (t.mate || t.gain >= 2) && !now.some((o) => o.move.to === t.move.to && (o.mate || o.gain >= 2)),
  );
  if (after.inCheck()) {
    return { kind: 'check', text: newThreat && !newThreat.mate ? `It gives check and attacks ${their(who)} ${NAME[newThreat.move.captured!]}.` : `It puts ${their(who)} king in check.` };
  }
  if (newThreat) {
    return newThreat.mate
      ? { kind: 'attack', text: 'It threatens checkmate!' }
      : { kind: 'attack', text: `It attacks ${their(who)} ${NAME[newThreat.move.captured!]} on ${newThreat.move.to}.` };
  }
  const fullMove = parseInt(fen.split(' ')[5] ?? '1', 10) || 1;
  const homeRank = me === 'w' ? '1' : '8';
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === homeRank && fullMove <= 15) {
    return { kind: 'develop', text: `It brings ${own(who)} ${NAME[m.piece]} into the game.` };
  }
  if (m.piece === 'p' && CENTER.has(m.to)) return { kind: 'center', text: 'It claims the middle of the board.' };
  return { kind: 'other', text: '' };
}

/* ================= feedback on your move ================= */

export interface CoachInput {
  fenBefore: string;
  uci: string;
  grade: Grade | null;
  /** The engine's best move in fenBefore. */
  best: string | null;
  /** Engine lines after the move (the coach to move), best first. */
  after: EngineLine[];
  /** Opening name, for book moves. */
  opening?: string | null;
}

export interface CoachNote {
  tone: 'great' | 'good' | 'okay' | 'bad';
  title: string;
  text: string;
  /** A better move in fenBefore, with the reason. */
  better?: { uci: string; san: string; why: string };
  /** The coach's punishing reply, drawn on the board after the move. */
  danger?: { from: Square; to: Square };
  tip?: string;
  /** Worth stopping the game for, so the player can take the move back. */
  pause: boolean;
  /** For mistakes: the skill it shows you need, so the coach can suggest a lesson. */
  skill?: Skill;
}

/** Skills the coach watches for in your games; each one maps to lessons. */
export type Skill = 'mate' | 'mate-danger' | 'safety' | 'defend' | 'captures' | 'opening' | 'tactics';

const SERIOUS = new Set<Grade>(['mistake', 'blunder', 'miss']);
const BAD = new Set<Grade>(['inaccuracy', 'mistake', 'blunder', 'miss']);

const PRAISE_TIP: Partial<Record<WhyKind, string>> = {
  castle: 'Castling early keeps your king safe. Great habit!',
  develop: 'Getting your knights and bishops out early is a great habit.',
  center: 'Pawns in the middle give your pieces room to move.',
  win: 'Grabbing free pieces is how games are won!',
};

/** What the coach says about the move you just played. */
export function coachFeedback(input: CoachInput): CoachNote | null {
  const { fenBefore, uci, grade, best } = input;
  let chess: Chess;
  try {
    chess = new Chess(fenBefore);
  } catch {
    return null;
  }
  const m = findMove(chess, uci);
  if (!m) return null;
  const me = chess.turn();
  const opp = other(me);
  const after = new Chess(m.after);
  const bestMove = best && best !== uci ? findMove(chess, best) : null;
  const better = bestMove ? { uci: best!, san: bestMove.san, why: simpleWhy(fenBefore, best!).text } : undefined;

  if (after.isCheckmate()) return { tone: 'great', title: 'Checkmate!', text: 'My king is trapped. You win!', pause: false };

  // Letting the coach checkmate you next move.
  const theirMate = after.moves({ verbose: true }).find((x) => x.san.endsWith('#'));
  if (theirMate) {
    return {
      tone: 'bad',
      title: 'Careful, that lets me checkmate you!',
      text: `Now I can play ${theirMate.san}, and your king would have no way out.`,
      danger: { from: theirMate.from, to: theirMate.to },
      better,
      tip: "Before each move, ask: after this, can my opponent give a check my king can't escape?",
      pause: true,
      skill: 'mate-danger',
    };
  }
  // Missing your own mate in one.
  const myMate = chess.moves({ verbose: true }).find((x) => x.san.endsWith('#'));
  if (myMate) {
    return {
      tone: 'bad',
      title: 'You had checkmate!',
      text: 'You could have won the game right away.',
      better: { uci: uciOf(myMate), san: myMate.san, why: 'It puts my king in check with nowhere to go.' },
      tip: 'Look at every check you can give. Sometimes one of them is checkmate!',
      pause: true,
      skill: 'mate',
    };
  }

  if (grade && BAD.has(grade)) {
    const serious = SERIOUS.has(grade);
    const topWin = input.after[0] ? winPercent(lineScore(input.after[0])) : null;
    // A capture the engine agrees with (or the engine has nothing to say yet).
    const engineAgrees = (cap: Move) => {
      if (topWin === null) return true;
      const l = input.after.find((x) => x.pv[0] === uciOf(cap));
      return !!l && winPercent(lineScore(l)) >= topWin - 10;
    };
    // A piece left where the coach can take it.
    const hang = winningCaptures(after, serious ? 1 : 2).find((t) => !t.mate && engineAgrees(t.move));
    if (hang) {
      const victim = NAME[hang.move.captured!];
      const attacker = NAME[hang.move.piece];
      const sq = hang.move.to;
      const tip = 'Before you move, check two things: is the piece safe on its new square, and is anything else left unguarded?';
      if (sq === m.to) {
        const defended = after.attackers(sq, me).length > 0;
        return {
          tone: 'bad',
          title: `Oops, your ${NAME[m.piece]} can be taken!`,
          text: defended
            ? `I can take it with my ${attacker} (${hang.move.san}). You can capture back, but you'd still lose more than I would.`
            : `Nothing protects it on ${sq}, so my ${attacker} can just take it (${hang.move.san}).`,
          danger: { from: hang.move.from, to: hang.move.to },
          better,
          tip,
          pause: serious,
          skill: 'safety',
        };
      }
      const wasThreatened = threatsBy(fenBefore, opp).some((t) => !t.mate && t.move.to === sq);
      if (wasThreatened) {
        return {
          tone: 'bad',
          title: `Your ${victim} is still in danger`,
          text: `My ${attacker} was already attacking your ${victim} on ${sq}, and that move didn't save it.`,
          danger: { from: hang.move.from, to: hang.move.to },
          better,
          tip: 'When a piece is attacked, you can move it away, protect it with another piece, or block the attack.',
          pause: serious,
          skill: 'defend',
        };
      }
      const wasGuard = chess.attackers(sq, me).includes(m.from);
      return {
        tone: 'bad',
        title: `That leaves your ${victim} unprotected`,
        text: wasGuard
          ? `Your ${NAME[m.piece]} was guarding your ${victim} on ${sq}. Now my ${attacker} can take it (${hang.move.san}).`
          : `Now my ${attacker} can take your ${victim} on ${sq} (${hang.move.san}).`,
        danger: { from: hang.move.from, to: hang.move.to },
        better,
        tip,
        pause: serious,
        skill: 'defend',
      };
    }
    // A free piece you didn't take.
    const missed = winningCaptures(chess, 2).find((t) => !t.mate && uciOf(t.move) !== uci && (!best || best === uciOf(t.move) || parseUci(best).to === t.move.to));
    if (missed) {
      const piece = NAME[missed.move.captured!];
      return {
        tone: 'bad',
        title: 'You missed a free piece!',
        text: `You could have taken my ${piece} on ${missed.move.to} with ${missed.move.san}.`,
        better: { uci: uciOf(missed.move), san: missed.move.san, why: simpleWhy(fenBefore, uciOf(missed.move)).text },
        tip: 'Every move, look at what you can capture. Free pieces add up fast!',
        pause: serious,
        skill: 'captures',
      };
    }
    // Anything else: say what the coach can do now.
    const replyUci = input.after[0]?.pv[0];
    const reply = replyUci ? findMove(after, replyUci) : null;
    const replyWhy = reply ? simpleWhy(m.after, replyUci!, 'me').text : '';
    const title =
      grade === 'inaccuracy'
        ? 'Okay, but there was a better move'
        : grade === 'mistake'
          ? 'Hmm, not the best'
          : grade === 'miss'
            ? 'You let a chance slip'
            : 'Oops, that was a big mistake';
    let text = reply ? `Now I can play ${reply.san}.${replyWhy ? ` ${replyWhy}` : ''}` : 'It makes things harder for you.';
    if (grade === 'miss') text = `You were doing great, but that gives me a way back into the game.${reply ? ` Now I can play ${reply.san}.` : ''}`;
    return {
      tone: grade === 'inaccuracy' ? 'okay' : 'bad',
      title,
      text,
      danger: serious && reply ? { from: reply.from, to: reply.to } : undefined,
      better,
      pause: serious,
      skill: serious ? (chess.moveNumber() <= 10 ? 'opening' : 'tactics') : undefined,
    };
  }

  const why = simpleWhy(fenBefore, uci);
  const said = why.text;
  const tip = PRAISE_TIP[why.kind];
  switch (grade) {
    case 'brilliant':
      return { tone: 'great', title: 'Brilliant!!', text: `You gave something up, and it works. ${said}`.trim(), tip, pause: false };
    case 'great':
      return { tone: 'great', title: 'Great move!', text: `That was the one move that keeps you on top. ${said}`.trim(), tip, pause: false };
    case 'best':
      return { tone: 'great', title: 'Best move!', text: said || 'Exactly what I would have played.', tip, pause: false };
    case 'excellent':
      return { tone: 'good', title: 'Excellent!', text: said || 'Almost perfect.', tip, pause: false };
    case 'good':
      return {
        tone: 'good',
        title: 'Good move',
        text: `${said ? `${said} ` : ''}${better ? `${better.san} was a tiny bit better.` : ''}`.trim() || 'Nice and solid.',
        tip,
        pause: false,
      };
    case 'book':
      return {
        tone: 'good',
        title: 'Nice opening move',
        text: `That's a well-known opening move${input.opening ? ` (${input.opening})` : ''}. ${said}`.trim(),
        tip,
        pause: false,
      };
    case 'forced':
      return { tone: 'good', title: 'The only move', text: 'There was nothing else you could play.', pause: false };
    case 'interesting':
      return {
        tone: 'okay',
        title: 'Interesting!',
        text: 'You gave up material to attack. Risky, but it could work.',
        better,
        pause: false,
      };
    default:
      return { tone: 'good', title: `You played ${m.san}`, text: said, pause: false };
  }
}

/* ================= the coach's own move, explained ================= */

export interface Narration {
  /** "I moved my knight to f6." */
  text: string;
  /** How to get out of check, when you're in check. */
  check?: string;
  /** A threat to watch out for, or a chance to grab. */
  alert?: string;
  /** The threat, to draw on the board. */
  danger?: { from: Square; to: Square };
}

/** How the side to move can get out of check, in plain words. */
export function checkHelp(fen: string): string {
  const chess = new Chess(fen);
  if (!chess.inCheck()) return '';
  const me = chess.turn();
  const king = chess.findPiece({ type: 'k', color: me })[0];
  const attackers = chess.attackers(king, other(me));
  const moves = chess.moves({ verbose: true });
  if (attackers.length > 1) {
    return 'Check from two of my pieces at once! The only way out is to move your king.';
  }
  const at = attackers[0];
  const piece = NAME[chess.get(at)!.type];
  const ways: string[] = [];
  if (moves.some((m) => m.piece === 'k' && m.to !== at)) ways.push('move your king to a safe square');
  if (moves.some((m) => m.to === at)) ways.push(`take my ${piece}`);
  if (moves.some((m) => m.piece !== 'k' && m.to !== at)) ways.push('put one of your pieces in the way');
  return `Check! My ${piece} on ${at} is attacking your king. You have to deal with it right now: ${orList(ways)}.`;
}

/** What the coach says after its own move: what it did, plus threats and chances when `warn` is on. */
export function narrateReply(fenBefore: string, uci: string, opts: { warn: boolean; best?: string | null }): Narration | null {
  let chess: Chess;
  try {
    chess = new Chess(fenBefore);
  } catch {
    return null;
  }
  const m = findMove(chess, uci);
  if (!m) return null;
  const coach = chess.turn();
  const after = new Chess(m.after);
  const out: Narration = { text: `I ${actionPhrase(m, 'me')}.` };
  if (after.isGameOver()) return out;
  if (after.inCheck()) {
    out.check = checkHelp(m.after);
    if (opts.warn && after.moves().some((s) => s.endsWith('#'))) out.alert = 'And you can checkmate me right back! Can you find it?';
    return out;
  }
  if (!opts.warn) return out;
  if (after.moves().some((s) => s.endsWith('#'))) {
    out.alert = 'Ooh, you can checkmate me in one move here. Can you find it?';
    return out;
  }
  const parts: string[] = [];
  const chance = winningCaptures(after, 2).find(
    (t) => !t.mate && (!opts.best || opts.best === uciOf(t.move) || parseUci(opts.best).to === t.move.to),
  );
  if (chance) parts.push(`Hmm, I think I left my ${NAME[chance.move.captured!]} unprotected. Can you spot it?`);
  const threats = threatsBy(m.after, coach);
  const mateThreat = threats.find((t) => t.mate);
  const pieceThreat = threats.find((t) => !t.mate && t.gain >= 2);
  if (mateThreat) {
    parts.push(`Watch out: I'm threatening checkmate with ${mateThreat.move.san}!`);
    out.danger = { from: mateThreat.move.from, to: mateThreat.move.to };
  } else if (pieceThreat) {
    const victim = NAME[pieceThreat.move.captured!];
    // Only a bishop, rook or queen with a square between it and the target can be blocked.
    const t = pieceThreat.move;
    const gap = Math.max(Math.abs(t.from.charCodeAt(0) - t.to.charCodeAt(0)), Math.abs(Number(t.from[1]) - Number(t.to[1]))) > 1;
    const blockable = gap && (t.piece === 'b' || t.piece === 'r' || t.piece === 'q');
    parts.push(`Careful: my ${NAME[t.piece]} is attacking your ${victim} on ${t.to}. Move your ${victim}${blockable ? ', protect it, or block the attack' : ' or protect it'}.`);
    out.danger = { from: pieceThreat.move.from, to: pieceThreat.move.to };
  }
  if (parts.length) out.alert = parts.join(' ');
  return out;
}

/* ================= game over ================= */

export function gameOverNote(fen: string, outcome: Outcome, you: Color): { title: string; text: string; tip?: string } {
  const chess = new Chess(fen);
  const stuck = chess.turn();
  if (outcome.kind === 'checkmate') {
    const king = chess.findPiece({ type: 'k', color: stuck })[0];
    const at = king ? chess.attackers(king, other(stuck))[0] : undefined;
    const by = at ? `${NAME[chess.get(at)!.type as PieceSymbol]} on ${at}` : '';
    if (outcome.winner === you) {
      return {
        title: 'Checkmate! You won!',
        text: `${by ? `Your ${by} attacks my king, and` : 'My king is in check and'} it has no safe square to go to. That's checkmate!`,
        tip: 'Ready for more? Try the next coach level up.',
      };
    }
    return {
      title: 'Checkmate. I win this one.',
      text: `${by ? `My ${by} attacks your king, and` : 'Your king is in check and'} it has nowhere to go.`,
      tip: 'Keep an eye on checks near your king, and leave it an escape square. Take back a few moves to see what happened, or play again!',
    };
  }
  switch (outcome.kind) {
    case 'stalemate':
      return stuck === you
        ? { title: "Stalemate: it's a draw", text: "You have no legal moves, but your king isn't in check. That counts as a draw." }
        : {
            title: "Stalemate: it's a draw",
            text: "I can't make any legal move, but my king isn't in check. That's a draw, not a win.",
            tip: "When you're far ahead, make sure the other king always has a move until you can checkmate it.",
          };
    case 'insufficient':
      return { title: "It's a draw", text: 'Neither of us has enough pieces left to checkmate.' };
    case 'repetition':
      return { title: "It's a draw", text: 'The same position came up three times.' };
    default:
      return { title: "It's a draw", text: 'Fifty moves went by without a capture or a pawn move.' };
  }
}

/* ================= hints ================= */

const NUDGE: Record<WhyKind, string> = {
  mate: "There's a checkmate here! Look at every check you can give.",
  promote: 'Can one of your pawns reach the last row?',
  win: 'One of my pieces can be taken. Look for a capture!',
  trade: 'Look for a fair trade.',
  guard: 'I have a threat. Can you stop it?',
  save: 'One of your pieces is in danger. Can you save it?',
  castle: 'Is your king safe? Think about castling.',
  check: 'Can you give a check?',
  attack: 'Can you attack one of my pieces?',
  develop: 'Try bringing another piece into the game.',
  center: 'Think about the middle of the board.',
  other: '',
};

/** Hint `step` (1 = a nudge, 2 = which piece, 3 = the move) towards `best`. */
export function hintFor(fen: string, best: string, step: number): { text: string; square?: Square; arrow?: boolean } | null {
  const chess = new Chess(fen);
  const m = findMove(chess, best);
  if (!m) return null;
  const why = simpleWhy(fen, best);
  if (step <= 1) return { text: NUDGE[why.kind] || `Look at your ${NAME[m.piece]}s.` };
  if (step === 2) return { text: `Try moving your ${NAME[m.piece]} on ${m.from}.`, square: m.from };
  return { text: `Play ${m.san}.${why.text ? ` ${why.text}` : ''}`, square: m.from, arrow: true };
}

/* ================= practice ================= */

export interface Practice {
  id: string;
  title: string;
  fen: string;
  intro: string;
}

export const PRACTICE: Practice[] = [
  {
    id: 'mate-rook',
    title: 'Checkmate in 1: the back row',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
    intro: "My king is stuck behind its own pawns. Can you checkmate it in one move? Look at your rook.",
  },
  {
    id: 'mate-queen',
    title: 'Checkmate in 1: queen and king',
    fen: 'k7/8/1K6/8/8/8/8/7Q w - - 0 1',
    intro: 'Your king guards the squares next to mine. Find a queen move that checks my king with no way out.',
  },
  {
    id: 'mate-ladder',
    title: 'Checkmate in 1: two rooks',
    fen: '7k/R7/8/8/8/8/8/1R4K1 w - - 0 1',
    intro: "Your rook on a7 blocks my king's escape row. Use your other rook to check me along the top row.",
  },
  {
    id: 'two-rooks',
    title: 'Two rooks vs. a king',
    fen: '8/8/8/4k3/8/8/8/R3K2R w - - 0 1',
    intro: 'Use your rooks like a ladder: one blocks a row, the other checks on the next row. Step by step, push my king to the edge.',
  },
  {
    id: 'queen',
    title: 'Queen and king vs. a king',
    fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1',
    intro: "Use your queen to shrink my king's box, then bring your king closer to help. Careful: if my king can't move but isn't in check, it's a draw (stalemate)!",
  },
  {
    id: 'rook',
    title: 'Rook and king vs. a king',
    fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1',
    intro: 'The trickiest one. Use your rook to cut my king off, walk your king closer, and push mine to the edge. Then check it along the edge.',
  },
];

export function practiceFor(fen: string): Practice | undefined {
  const key = fen.split(' ').slice(0, 2).join(' ');
  return PRACTICE.find((p) => p.fen.split(' ').slice(0, 2).join(' ') === key);
}
