/**
 * The coach's chat. Questions about the game are answered here from facts the
 * app already has (the engine's move, threats, the coach's notes), so the
 * answers are always right. Open questions go to the local language model,
 * which gets the same facts in `factSheet` so it doesn't make up the position.
 */
import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { NAME, SIDE, VALUE, joinList, other, parseUci, turnOf } from './chessutil';
import { simpleWhy, threatsBy } from './coach';
import { attackOn, dangerRank, kingDanger } from './danger';

/** One move of the game, with what the coach made of it. */
export interface LogEntry {
  /** Move number. */
  no: number;
  color: Color;
  who: 'you' | 'me';
  san: string;
  /** The coach's note on the player's move, or the reason for its own move. */
  note: string;
}

export interface ChatContext {
  view: 'play' | 'learn';
  fen: string;
  /** The side the player plays. */
  side: Color;
  /** The game so far, move by move. */
  log: LogEntry[];
  /** The engine's best move (UCI) for the side to move, once it's sure enough. */
  best: string | null;
  /** The engine's score from the player's side: centipawns, or mate in N (negative: the coach mates). */
  score: { cp?: number; mate?: number } | null;
  opening: string | null;
  /** The coach's note on the player's last move. */
  last: { san: string; title: string; text: string; better?: string } | null;
  /** The coach's last move: what it did, why, and any warning that came with it. */
  reply: { san: string; text: string; why: string; alert?: string } | null;
  /** In the Courses view: the exercise on the board. */
  lesson: { title: string; task: string; prompt: string; hint?: string } | null;
  /** When the game is over: how it ended. */
  over: string | null;
}

export type Intent =
  | 'reveal'
  | 'greet'
  | 'thanks'
  | 'help'
  | 'lesson'
  | 'piece'
  | 'values'
  | 'pieces'
  | 'define'
  | 'mate'
  | 'danger'
  | 'hint'
  | 'best'
  | 'eval'
  | 'last'
  | 'reply'
  | 'opening'
  | 'unknown';

export interface ChatArrow {
  from: Square;
  to: Square;
  kind: 'best' | 'danger' | 'chance';
}

export interface ChatAnswer {
  intent: Intent;
  text: string;
  arrows?: ChatArrow[];
  /** A move kept back until the player says "show me". */
  reveal?: { text: string; arrow: ChatArrow };
  /** False when the built-in coach couldn't answer: the language model may do better. */
  sure: boolean;
}

/* ================= understanding the question ================= */

const PIECES: Record<string, PieceSymbol> = { pawn: 'p', knight: 'n', horse: 'n', bishop: 'b', rook: 'r', castle: 'r', queen: 'q', king: 'k' };

const GLOSSARY: [RegExp, string][] = [
  [/double check/, 'Double check is check from two pieces at once. The only way out is to move the king.'],
  [/discovered/, 'A discovered attack: you move one piece out of the way, and the piece behind it attacks. If the piece in front also attacks something, that is two threats at once.'],
  [/checkmate|\bmate\b/, "Checkmate is a check the king can't escape: it can't step to a safe square, nothing can block, and the attacker can't be taken. It ends the game."],
  [/stalemate/, "Stalemate is when the player to move has no legal move but isn't in check. It's a draw, so when you're winning, always leave the king a square or checkmate it."],
  [/\bcheck\b/, 'Check means the king is attacked. The player must deal with it right away: move the king, block the attack, or capture the attacker.'],
  [/castl/, "Castling moves your king two squares toward a rook, and the rook jumps to the other side of the king. It hides the king and brings the rook out. You can't castle if either piece has moved, if anything is in between, or out of, through or into check."],
  [/en passant/, 'En passant: when a pawn jumps two squares and lands right beside an enemy pawn, that pawn may take it as if it had moved only one square. Only on the very next move.'],
  [/promot/, 'When a pawn reaches the far side of the board it turns into a queen, rook, bishop or knight. Almost always a queen.'],
  [/fork/, 'A fork is one piece attacking two things at once. Your opponent can only save one of them. Knights are great at forks.'],
  [/\bpin/, "A pin is when a piece can't move without exposing something more valuable behind it. If the thing behind is the king, the pinned piece can't move at all."],
  [/skewer/, 'A skewer is a pin the other way round: you attack a valuable piece, it moves away, and you take the piece behind it.'],
  [/luft/, 'Luft (German for "air") is a pawn move in front of your castled king, like h3, so the king has an escape square and a back-rank checkmate no longer works.'],
  [/back.?rank/, 'A back-rank checkmate happens when a king is stuck on its back row behind its own pawns, and a rook or queen checks along that row. Fix it with luft: one pawn step in front of the king.'],
  [/smother/, "A smothered mate is a knight check on a king that is boxed in by its own pieces. Knights jump, so the check can't be blocked."],
  [/gambit/, 'A gambit is an opening where you give away a pawn (or more) on purpose to get your pieces out faster or attack.'],
  [/develop/, 'Developing means bringing your knights and bishops off the back row so they join the game. Do it early.'],
  [/cent(er|re)/, 'The center is the four middle squares, d4, e4, d5 and e5. Pieces there reach more of the board, so fight for them early.'],
  [/tempo/, 'A tempo is one move of time. Gaining a tempo means making a useful move that also forces your opponent to react.'],
  [/sacrific/, 'A sacrifice is giving up material on purpose to get something better, like a checkmate attack or a bigger piece back.'],
  [/zugzwang/, 'Zugzwang is when any move you make makes things worse, and you would rather pass. It happens a lot in endgames.'],
  [/opposition/, 'Opposition is when the two kings stand facing each other with one square between them. The player who does not have to move usually wins the standoff in a pawn endgame.'],
  [/blunder/, 'A blunder is a really bad move, usually one that loses a piece or allows checkmate. Before every move, check what your opponent could do next.'],
  [/\bdraw\b/, 'A draw is a game nobody wins: stalemate, not enough pieces to checkmate, the same position three times, or fifty moves with no capture or pawn move.'],
];

const HOW_PIECES_MOVE: Record<PieceSymbol, string> = {
  p: 'A pawn moves straight forward one square, or two on its first move. It captures one square diagonally forward. On the last row it becomes a queen (or another piece).',
  n: 'A knight moves in an L: two squares one way, then one square to the side. It is the only piece that jumps over others, and it captures where it lands.',
  b: 'A bishop moves diagonally as far as it likes, and always stays on squares of one color.',
  r: 'A rook moves in straight lines, up, down, left or right, as far as it likes.',
  q: 'The queen moves like a rook and a bishop together: straight lines and diagonals, as far as she likes. She is the strongest piece.',
  k: 'The king moves one square in any direction. It can never move into check. Once per game it can castle.',
};

const clean = (q: string) =>
  q
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[^a-z0-9' #+=-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** What the player is asking about. */
export function detectIntent(question: string, view: 'play' | 'learn' = 'play'): Intent {
  const q = clean(question);
  if (!q) return 'unknown';
  if (/^((ok |okay |yes |yeah |please )?(show me|show it|tell me|just tell me|reveal( it)?|i give up|what is it|which (one|move)))( it| the move| the answer| please| pls| then)*[ .!?]*$/.test(q)) return 'reveal';
  const words = q.split(' ').length;
  if (words <= 4 && /^(hi|hello|hey|hiya|yo|howdy|good (morning|afternoon|evening))\b/.test(q)) return 'greet';
  if (/\b(thanks|thank you|thx|ty|cheers)\b/.test(q) && words <= 6) return 'thanks';
  if (/\b(what can you do|how do(es)? (this|you|the chat) work)\b|^(who|what) are you( exactly)?[ ?!.]*$/.test(q) || q === 'help') return 'help';
  if (view === 'learn' && /\b(stuck|hint|help|what do i do|how do i (solve|do) this|i don't get it|confused)\b/.test(q)) return 'lesson';
  if (/\bhow (does|do|can) (a |an |the |my )?(pawn|knight|horse|bishop|rook|castle|queen|king)s? (move|moves|capture|take|work|go)\b/.test(q)) return 'piece';
  if (/\b(strongest|most powerful|weakest|most valuable|best) piece\b|\bpiece is (the )?(strongest|most powerful|weakest|most valuable|best)\b|\bpiece values?\b|\bvalue of (a |the )?(pawn|knight|bishop|rook|queen|pieces)\b|\bhow (much|many points) (is|are) (a |the )?(pawn|knight|bishop|rook|queen)s?( worth)?\b/.test(q)) return 'values';
  if (/\b(what|which) pieces (do|have) (i|you|we)\b|\b(my|your) pieces\b|\bpieces (do i have )?left\b|\bwhat do (i|you) have left\b|\bwhere (is|are) my\b/.test(q)) return 'pieces';
  if (/\b(what('s| is| are| does)|define|meaning of|explain|tell me about)\b/.test(q) && GLOSSARY.some(([re]) => re.test(q)) && !/\b(my|this|that) (move|position)\b/.test(q)) {
    return 'define';
  }
  if (/\b(how (do|can|could|to|should) i (checkmate|mate|win|finish)|can i (checkmate|mate|win)|checkmate (you|him|her|them|the king|your king)|is there (a )?(checkmate|mate)|any (checkmate|mate))\b/.test(q)) {
    return 'mate';
  }
  if (
    /\b(danger|threat|threats|threaten|threatening|safe|checkmate me|mate me|attack(ing)? me|in trouble|watch out|under attack|going to lose|about to lose)\b/.test(q) ||
    /\bwhat (is|are|was) (you|they|he|she|my opponent|the coach|the bot) (doing|planning|threatening|up to|trying)\b/.test(q)
  ) {
    return 'danger';
  }
  if (/\b(hint|clue|nudge|give me an idea)\b/.test(q)) return 'hint';
  if (
    /\b((best|good|next|right|strong(est)?|top|winning) move|what (should|do|can|would) i (play|do|move)|what now|any (ideas|tips|suggestions)|suggest|help me|where should i move|which move)\b/.test(q)
  ) {
    return 'best';
  }
  if (/\b(who('s| is) winning|am i winning|am i losing|eval(uation)?|score|how am i doing|who('s| is) better|advantage|ahead|behind)\b/.test(q)) return 'eval';
  if (/\b(why did you|your (last )?move|what did you (do|play)|why (that|this) move)\b/.test(q)) return 'reply';
  if (/\b(my (last )?move|that move|why (was|is) (that|it|my move) (bad|good|a mistake|a blunder|wrong|best)|what did i do wrong|explain (my|that|the last) move|was (that|it|my move) (good|bad|ok|okay))\b/.test(q)) {
    return 'last';
  }
  if (/\b(what|which) opening\b|\bopening (is this|name|called)\b|\bname of (this|the) opening\b/.test(q)) return 'opening';
  return 'unknown';
}

/* ================= answers from the facts ================= */

function sanOf(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    const u = parseUci(uci);
    return chess.move({ from: u.from, to: u.to, promotion: u.promotion }).san;
  } catch {
    return null;
  }
}

function material(chess: Chess, color: Color): number {
  let n = 0;
  for (const row of chess.board()) for (const p of row) if (p && p.color === color) n += VALUE[p.type];
  return n;
}

/** Pieces of `color` that the other side can win right now (or next move). */
function looseFor(fen: string, color: Color) {
  return threatsBy(fen, other(color)).filter((t) => !t.mate && t.gain >= 2);
}

/** Ends a phrase with a full stop unless it already ends with punctuation: "Good move" → "Good move.", "Great move!" stays. */
export function sentence(s: string): string {
  const t = s.trim();
  return !t || /[.!?…:]$/.test(t) ? t : `${t}.`;
}

/** Who is better, from the engine's score, in the coach's voice. */
export function verdict(score: ChatContext['score']): string | null {
  if (!score) return null;
  if (score.mate !== undefined) {
    if (score.mate === 0) return null;
    return score.mate > 0 ? `You have a forced checkmate in ${score.mate}!` : `I have a forced checkmate in ${-score.mate}. Look out!`;
  }
  const cp = score.cp ?? 0;
  const a = Math.abs(cp);
  const you = cp > 0;
  if (a < 35) return "It's about even.";
  if (a < 90) return you ? "You're a little better." : "I'm a little better.";
  if (a < 200) return you ? "You're clearly better." : "I'm clearly better.";
  if (a < 500) return you ? "You're winning!" : "I'm winning.";
  return you ? "You're totally winning!" : "I'm totally winning.";
}

/**
 * "You're up a pawn." / "You're down 5 points of material." With the engine's
 * score, it also explains when material and the score disagree.
 */
function materialText(chess: Chess, side: Color, score: ChatContext['score'] = null): string {
  const diff = material(chess, side) - material(chess, other(side));
  const cp = score?.mate !== undefined ? (score.mate > 0 ? 10000 : -10000) : score?.cp;
  if (diff === 0) {
    // Even material but a big edge: say where the edge comes from, so the two don't seem to disagree.
    const edge = score?.mate === undefined ? score?.cp : undefined;
    if (edge !== undefined && edge >= 150) return 'Material is even, but your pieces are doing more. Look for a way to win something.';
    if (edge !== undefined && edge <= -150) return 'Material is even, but I have threats. Check what my pieces are attacking.';
    return 'Material is even.';
  }
  const n = Math.abs(diff);
  const amount = n === 1 ? 'a pawn' : `${n} points of material`;
  if (diff < 0 && n >= 2 && cp !== undefined && cp > -90) return `You're down ${amount} for now, but you should be able to win it back.`;
  if (diff > 0 && n >= 2 && cp !== undefined && cp < 90) return `You're up ${amount}, but my position makes up for it.`;
  return diff > 0 ? `You're up ${amount}.` : `You're down ${amount}.`;
}

/** The engine's move with its reason, or a plain word when there's no simple reason. */
function withWhy(lead: string, why: string): string {
  return `${lead} ${why || 'The engine likes this quiet move best.'}`;
}

/** The built-in answer to a question about the game. */
export function answer(question: string, ctx: ChatContext): ChatAnswer {
  const intent = detectIntent(question, ctx.view);
  const say = (text: string, extra: Partial<ChatAnswer> = {}): ChatAnswer => ({ intent, text, sure: true, ...extra });
  let chess: Chess | null = null;
  try {
    chess = new Chess(ctx.fen);
  } catch {
    chess = null;
  }
  const yourTurn = turnOf(ctx.fen) === ctx.side;

  switch (intent) {
    case 'greet':
      return say("Hi! I'm your coach. Ask me what to play, whether your king is safe, how to checkmate, or what a chess word means.");
    case 'thanks':
      return say('Any time! Good luck.');
    case 'help':
      return say(
        'I can tell you a good move and why, warn you about threats to your king, explain the coach\'s last move or yours, say who is winning, and explain chess words like "fork" or "en passant". Turn on smart chat to ask anything else.',
      );
    case 'piece': {
      const word = Object.keys(PIECES).find((w) => clean(question).includes(w))!;
      return say(HOW_PIECES_MOVE[PIECES[word]]);
    }
    case 'values':
      return say(
        'The queen is the strongest piece, worth about 9 pawns. A rook is worth 5, a bishop or a knight 3, and a pawn 1. The king has no points because it can never be traded: if it is checkmated, the game is over.',
      );
    case 'define': {
      const q = clean(question);
      const hit = GLOSSARY.find(([re]) => re.test(q))!;
      return say(hit[1]);
    }
    case 'lesson': {
      const l = ctx.lesson;
      if (!l) return say('Pick a lesson from the list and I will help you with it.');
      return say(`${l.task}: ${l.prompt}${l.hint ? ` Hint: ${l.hint}` : ' Try the Hint button under the lesson for step-by-step help.'}`);
    }
    default:
      break;
  }

  const mateIn = yourTurn && ctx.score?.mate !== undefined && ctx.score.mate > 0 ? ctx.score.mate : null;
  if (ctx.view === 'learn' && !ctx.lesson && ['best', 'hint', 'mate', 'danger', 'eval', 'last', 'reply'].includes(intent)) {
    return say('Pick a lesson first, then ask me about it.');
  }
  if (ctx.view === 'learn' && ctx.lesson && (intent === 'best' || intent === 'hint' || intent === 'mate')) {
    const l = ctx.lesson;
    return say(`${l.prompt}${l.hint ? ` Hint: ${l.hint}` : ''} The Hint button can show you more, step by step.`);
  }
  if (ctx.over && intent === 'eval') return say(`The game is over. ${ctx.over}`);
  if (ctx.over && ['best', 'hint', 'danger', 'mate'].includes(intent)) return say('The game is over, so there are no more moves to find. Start a new game and ask me again!');
  if (!chess) return { intent, text: "I can't read the position on the board right now.", sure: false };

  switch (intent) {
    case 'hint':
    case 'best': {
      if (!yourTurn) return say("It's my move right now. Ask me again once I've played, and I'll help you find yours.");
      const best = ctx.best;
      if (best) {
        const san = sanOf(ctx.fen, best);
        const u = parseUci(best);
        const why = simpleWhy(ctx.fen, best, 'you').text;
        const arrow: ChatArrow = { from: u.from, to: u.to, kind: 'best' };
        if (intent === 'hint' && san) {
          const piece = NAME[chess.get(u.from)!.type];
          return say(`Look at your ${piece} on ${u.from}. Say "show me" if you want the move.`, { reveal: { text: withWhy(`Play ${san}.`, why), arrow } });
        }
        return say(withWhy(`Try ${san}.`, why), { arrows: [arrow] });
      }
      // No engine answer yet: the rules still spot the big things.
      const att = attackOn(ctx.fen, ctx.side);
      if (att?.mateNow) {
        const m = att.mates[0];
        return say('You have a checkmate in one move! Look for a check that leaves my king nowhere to go. Say "show me" to see it.', {
          reveal: { text: `${m.san} is checkmate.`, arrow: { from: m.from, to: m.to, kind: 'chance' } },
        });
      }
      const grab = looseFor(ctx.fen, other(ctx.side))[0];
      if (grab) {
        return say(`You can win my ${NAME[grab.move.captured!]} on ${grab.move.to} with ${grab.move.san}.`, {
          arrows: [{ from: grab.move.from, to: grab.move.to, kind: 'chance' }],
        });
      }
      return say("I'm still thinking about this one. Meanwhile, look at every check, capture and threat first, then bring out a piece that isn't doing anything yet.", { sure: false });
    }
    case 'danger': {
      const d = kingDanger(ctx.fen, ctx.side, 'coach');
      const loose = yourTurn ? looseFor(ctx.fen, ctx.side) : [];
      const arrows: ChatArrow[] = [];
      const parts: string[] = [];
      const t = loose[0];
      if (d && dangerRank(d.level) >= 1) {
        // The chat draws only the red checkmate arrows, so it doesn't point at orange ones.
        parts.push(`${sentence(d.headline)} ${d.text.replace(' (orange arrows)', '')}`);
        for (const m of d.mates) arrows.push({ from: m.from, to: m.to, kind: 'danger' });
        if (t) parts.push(`Also watch your ${NAME[t.move.captured!]} on ${t.move.to}: my ${NAME[t.move.piece]} can take it.`);
      } else if (t) {
        parts.push(`Your king is safe right now, but watch your ${NAME[t.move.captured!]} on ${t.move.to}: my ${NAME[t.move.piece]} can take it.`);
      } else parts.push("You're safe right now. None of my pieces is aiming at your king, and nothing of yours is hanging.");
      if (t) arrows.push({ from: t.move.from, to: t.move.to, kind: 'danger' });
      return say(parts.join(' '), { arrows });
    }
    case 'mate': {
      const att = attackOn(ctx.fen, ctx.side);
      if (yourTurn && att?.mateNow) {
        const m = att.mates[0];
        return say('Yes! You have a checkmate in one move. Look for a check that leaves my king no square to run to. Say "show me" to see it.', {
          reveal: { text: `${m.san} is checkmate.`, arrow: { from: m.from, to: m.to, kind: 'chance' } },
        });
      }
      if (mateIn && ctx.best) {
        const san = sanOf(ctx.fen, ctx.best);
        const u = parseUci(ctx.best);
        return say(`You have a forced checkmate in ${mateIn} moves! It starts with ${san}.`, { arrows: [{ from: u.from, to: u.to, kind: 'best' }] });
      }
      return say(mateAdvice(chess, ctx.side, new Set(att?.aims.map((a) => a.from) ?? []).size));
    }
    case 'pieces': {
      const coach = other(ctx.side);
      const mine = pieceList(chess, ctx.side);
      const theirs = pieceList(chess, coach);
      return ctx.view === 'play'
        ? say(`You have: ${mine}. I have: ${theirs}.`)
        : say(`${SIDE[ctx.side]} has: ${mine}. ${SIDE[coach]} has: ${theirs}.`);
    }
    case 'eval':
      return say(`${verdict(ctx.score) ?? ''} ${materialText(chess, ctx.side, ctx.score)}`.trim());
    case 'last': {
      const l = ctx.last;
      if (!l) return say(ctx.log.some((e) => e.who === 'you') ? "I haven't finished looking at your last move yet. Ask again in a moment." : "You haven't made a move yet.");
      return say(`About ${l.san}: ${sentence(l.title)}${l.text ? ` ${sentence(l.text)}` : ''}${l.better ? ` Better was ${l.better}.` : ''}`);
    }
    case 'reply': {
      const r = ctx.reply;
      if (!r) return say("I haven't moved yet.");
      const why = r.why && !/castled/.test(r.text) ? r.why : /castled/.test(r.text) ? '' : "Nothing tricky: it's just a quiet move.";
      return say([r.text, why, r.alert].filter(Boolean).join(' '));
    }
    case 'opening':
      return say(ctx.opening ? `This is the ${ctx.opening}.` : "This position doesn't match an opening I know by name. Maybe we've left the opening already.");
    default:
      return { intent, text: '', sure: false };
  }
}

/** `aims`: how many of the player's pieces aim at or near the coach's king. */
function mateAdvice(chess: Chess, side: Color, aims: number): string {
  const mine = chess
    .board()
    .flat()
    .filter((p) => p && p.color === side && p.type !== 'k')
    .map((p) => p!.type);
  const theirs = chess
    .board()
    .flat()
    .filter((p) => p && p.color !== side && p.type !== 'k');
  const aiming = aims ? ` Right now ${aims === 1 ? 'one of your pieces is' : `${aims} of your pieces are`} aiming near my king.` : '';
  if (!theirs.length) {
    if (mine.includes('q')) return 'With a queen: move her a knight\'s jump away from my king to box it in, walk your king closer, then check along the edge. Careful not to leave my king with no moves and no check: that\'s stalemate.';
    if (mine.filter((t) => t === 'r').length >= 2) return 'With two rooks: use one to cut my king off along a row, check with the other on the next row, and repeat like climbing a ladder until my king is on the edge.';
    if (mine.includes('r')) return 'With one rook: cut my king off with the rook, bring your king in front of mine, and push mine to the edge. Then check along the edge.';
  }
  return `Checkmate is a check that leaves the king nowhere to go. Bring more pieces toward my king, cover the squares around it, then look for a check.${aiming} The "Checkmate patterns" course shows the most common ways.`;
}

/* ================= facts for the language model ================= */

function pieceList(chess: Chess, color: Color): string {
  const order: PieceSymbol[] = ['k', 'q', 'r', 'b', 'n', 'p'];
  const out: string[] = [];
  for (const t of order) {
    const squares = chess.findPiece({ type: t, color });
    if (!squares.length) continue;
    out.push(`${NAME[t]}${squares.length > 1 ? 's' : ''} ${joinList(squares.sort())}`);
  }
  return out.join('; ');
}

/** Most moves the game log keeps; older ones are dropped twenty at a time, so the log's start rarely changes. */
const LOG_MAX = 40;

/**
 * The game so far, one move per line, oldest first, with what the coach made of
 * each move. It only grows as the game goes on, so the model can keep what it
 * has already read and only read the new moves.
 */
export function gameLog(ctx: ChatContext): string {
  if (!ctx.log.length) return 'No moves yet.';
  const start = ctx.log.length > LOG_MAX ? Math.floor((ctx.log.length - LOG_MAX / 2) / (LOG_MAX / 2)) * (LOG_MAX / 2) : 0;
  const lines = ctx.log.slice(start).map((e) => `${e.no}${e.color === 'w' ? '.' : '...'} ${e.who === 'you' ? 'You' : 'Me'}: ${e.san}${e.note ? ` (${e.note})` : ''}`);
  if (start) lines.unshift(`(The first ${start} moves are left out.)`);
  return lines.join('\n');
}

/**
 * Facts about the position on the board, true by construction, written the way
 * the coach talks: "you" is the player, "I" is the coach.
 */
export function nowFacts(ctx: ChatContext): string {
  const lines: string[] = [];
  const you = ctx.side;
  const coach = other(you);
  let chess: Chess | null = null;
  try {
    chess = new Chess(ctx.fen);
  } catch {
    chess = null;
  }
  if (ctx.view === 'learn') {
    lines.push('You are doing a lesson in the Courses.');
    if (ctx.lesson) {
      lines.push(`Lesson: "${ctx.lesson.title}". Task: ${ctx.lesson.task}. What I asked you to do: ${ctx.lesson.prompt}`);
      if (ctx.lesson.hint) lines.push(`Hint for this exercise: ${ctx.lesson.hint}`);
      lines.push(`You play ${SIDE[you]} in this exercise.`);
    }
    if (chess) {
      lines.push(`White pieces: ${pieceList(chess, 'w')}.`);
      lines.push(`Black pieces: ${pieceList(chess, 'b')}.`);
    }
    return lines.map((l) => `- ${l}`).join('\n');
  }
  if (!chess) return '- The board could not be read.';
  const turn = chess.turn();
  const yourTurn = turn === you;
  lines.push(`You play ${SIDE[you]} and I play ${SIDE[coach]}. It's ${yourTurn ? 'your' : 'my'} turn.`);
  lines.push(`Your pieces: ${pieceList(chess, you)}.`);
  lines.push(`My pieces: ${pieceList(chess, coach)}.`);
  const plain = materialText(chess, you);
  lines.push(plain);
  if (chess.inCheck()) lines.push(yourTurn ? 'Your king is in check.' : 'My king is in check.');
  if (ctx.opening) lines.push(`Opening: ${ctx.opening}.`);
  if (ctx.over) {
    lines.push(`The game is over. ${ctx.over}`);
    return lines.map((l) => `- ${l}`).join('\n');
  }
  const d = kingDanger(ctx.fen, you, 'coach');
  lines.push(d && dangerRank(d.level) >= 1 ? `Your king: ${d.text}` : 'Your king is safe.');
  if (yourTurn) {
    const loose = looseFor(ctx.fen, you);
    if (loose.length) lines.push(`I can take your ${joinList(loose.map((t) => `${NAME[t.move.captured!]} on ${t.move.to}`))}.`);
    const att = attackOn(ctx.fen, you);
    if (att?.mateNow) lines.push(`You can checkmate me right now with ${att.mates[0].san}.`);
    const grab = looseFor(ctx.fen, coach)[0];
    if (grab) lines.push(`You can win my ${NAME[grab.move.captured!]} on ${grab.move.to} with ${grab.move.san}.`);
  }
  // The engine's view comes last: it arrives a moment later and changes as the engine thinks, and
  // at the end it costs the model only these few lines to read again, not the whole position.
  const v = verdict(ctx.score);
  if (v) {
    const edge = materialText(chess, you, ctx.score);
    lines.push(`Who is better: ${v}${edge !== plain ? ` ${edge}` : ''}`);
  }
  if (yourTurn && ctx.best) {
    const san = sanOf(ctx.fen, ctx.best);
    const why = simpleWhy(ctx.fen, ctx.best, 'you').text;
    if (san) lines.push(`Best move for you (the engine's choice): ${san}.${why ? ` ${why}` : ''}`);
  }
  return lines.map((l) => `- ${l}`).join('\n');
}

/** Everything the language model is told about the game: the moves so far, then the position now. */
export function factSheet(ctx: ChatContext): string {
  return ctx.view === 'play' ? `GAME SO FAR:\n${gameLog(ctx)}\n\nRIGHT NOW:\n${nowFacts(ctx)}` : `RIGHT NOW:\n${nowFacts(ctx)}`;
}

export const SYSTEM_PROMPT =
  'You are Coach, a friendly chess coach inside a chess app, talking with a beginner. You play games against them and teach them lessons. ' +
  'Chess basics: the queen is the strongest piece (9 points), then the rook (5), bishop and knight (3 each) and pawn (1). The king is not worth points: it can never be captured, and checkmating it wins the game. ' +
  'Answer in one to three short, simple sentences. Everything below is written the way you talk: "you" is the player and "I" is you, the coach. Always talk to the player as "you". ' +
  "Use it for anything about the current game or lesson, and never make up moves, pieces or squares that aren't there. If it doesn't cover the question, give general chess advice. Be warm and encouraging. Plain text only: no lists, no markdown.";

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * The messages for the language model. The rules and the facts come first, then
 * the recent conversation, then the question: while the board doesn't change,
 * each question starts with the same text as the last one, and the model can
 * skip re-reading it.
 */
export function buildMessages(history: ChatTurn[], question: string, ctx: ChatContext): { role: 'system' | 'user' | 'assistant'; content: string }[] {
  return [
    { role: 'system', content: `${SYSTEM_PROMPT}\n\n${factSheet(ctx)}` },
    ...history.slice(-6),
    { role: 'user', content: question },
  ];
}

const YOU_VERB: Record<string, string> = { has: 'have', is: 'are', was: 'were', does: 'do', needs: 'need', wants: 'want', plays: 'play' };

/**
 * Tidies a model reply for the chat bubble: no markdown, a few sentences at most,
 * and "the player" turned back into "you" when a small model slips into it.
 */
export function tidyReply(text: string, maxSentences = 4): string {
  let t = text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/\*\*|__|`|^#+\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/\bThe player's\b/g, 'Your')
    .replace(/\bthe player's\b/g, 'your')
    .replace(/\bThe player\b/g, 'You')
    .replace(/\bthe player\b/g, 'you')
    .replace(/\bThe coach's\b/g, 'My')
    .replace(/\bthe coach's\b/g, 'my')
    .replace(/\b(you|You) (has|is|was|does|needs|wants|plays)\b/g, (_m, y: string, v: string) => `${y} ${YOU_VERB[v]}`)
    .trim();
  const sentences = t.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [t];
  if (sentences.length > maxSentences) t = sentences.slice(0, maxSentences).join('').trim();
  return t;
}
