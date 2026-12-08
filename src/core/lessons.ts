/**
 * Courses 1–6: short lessons with exercises on the board.
 *
 * Exercise kinds:
 *  - stars: move your pieces to collect stars (no check rules; a star on an
 *    enemy piece means capturing it). Teaches how pieces move and capture.
 *  - move:  one move in a real position that must meet a goal (checkmate,
 *    save a piece, block…). Any move that meets the goal counts.
 *  - line:  a short sequence: your moves, with my replies played for you.
 *  - play:  play it out against the engine until the goal (e.g. checkmate).
 *  - good:  any move the engine rates as good.
 *  - quiz:  a question with a few answers.
 */
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { NAME, VALUE, other, parseUci, seeCapture, winningCaptures } from './chessutil';
import { threatsBy } from './coach';
import type { PieceCode } from '../ui/pieces';

/* ================= content types ================= */

export type Goal =
  | { type: 'mate' }
  | { type: 'check' }
  | { type: 'capture-free' }
  | { type: 'save'; square: Square }
  | { type: 'defend'; square: Square }
  | { type: 'block'; square: Square }
  | { type: 'escape'; how: 'king' | 'block' | 'capture' }
  | { type: 'castle' }
  | { type: 'develop' }
  | { type: 'center' }
  | { type: 'exact'; moves: string[]; why?: string };

interface Base {
  /** What to do, said by the coach. */
  prompt: string;
  /** Said when it's solved. */
  done?: string;
  hint?: string;
}

export type Exercise =
  | (Base & { kind: 'stars'; fen: string; stars: Square[]; fixed?: Square[] })
  | (Base & { kind: 'move'; fen: string; goal: Goal; solution: string })
  | (Base & { kind: 'line'; fen: string; moves: string[]; steps: string[] })
  | (Base & { kind: 'play'; fen: string; goal: 'mate' })
  /** `opening`: also hold the move to the opening rules (center, develop, castle). */
  | (Base & { kind: 'good'; fen: string; maxLoss: number; opening?: boolean })
  | (Base & { kind: 'quiz'; fen?: string; options: string[]; answer: number; why: string });

export interface Lesson {
  id: string;
  title: string;
  intro: string;
  exercises: Exercise[];
}

export interface Course {
  id: string;
  n: number;
  title: string;
  blurb: string;
  lessons: Lesson[];
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const sq = (list: string) => list.split(' ') as Square[];

/* ================= the courses ================= */

export const COURSES: Course[] = [
  {
    id: 'c1',
    n: 1,
    title: 'How the pieces move',
    blurb: 'Every piece has its own way of moving. Learn them all by collecting stars.',
    lessons: [
      {
        id: 'c1-rook',
        title: 'The rook',
        intro: 'The rook moves in straight lines: up, down, left or right, as many squares as it likes.',
        exercises: [
          { kind: 'stars', fen: '8/8/8/8/8/8/8/R7', stars: sq('a6 f6 f2'), prompt: 'Drag your rook to collect all the stars.', done: 'Nice! Straight lines, as far as you like.' },
          {
            kind: 'stars',
            fen: '8/8/8/P7/8/8/8/R3N3',
            stars: sq('h4 a8'),
            fixed: sq('a5 e1'),
            prompt: "A rook can't jump over pieces, not even your own. Find a way around them.",
            hint: 'Go up first, then across.',
            done: 'You found the way around!',
          },
        ],
      },
      {
        id: 'c1-bishop',
        title: 'The bishop',
        intro: 'The bishop moves diagonally, as far as it likes. It always stays on squares of the same color.',
        exercises: [
          { kind: 'stars', fen: '8/8/8/8/8/8/8/2B5', stars: sq('f4 h6 d8'), prompt: 'Collect the stars with your bishop.', done: 'Diagonals mastered!' },
          {
            kind: 'quiz',
            prompt: 'Your bishop starts on a dark square. Can it ever reach a light square?',
            options: ['Yes, if it moves enough', 'No, never'],
            answer: 1,
            why: "Diagonal moves always stay on the same color. That's why each side has one light-square bishop and one dark-square bishop.",
          },
        ],
      },
      {
        id: 'c1-queen',
        title: 'The queen',
        intro: 'The queen moves like a rook and a bishop together: straight lines and diagonals. That makes her the strongest piece.',
        exercises: [{ kind: 'stars', fen: '8/8/8/8/8/8/8/3Q4', stars: sq('a4 h4 e8 b5'), prompt: 'Collect the stars with your queen.', done: "She's fast, isn't she?" }],
      },
      {
        id: 'c1-king',
        title: 'The king',
        intro: "The king moves just one square in any direction. It's slow, but it's the piece that matters most: if it gets trapped, you lose.",
        exercises: [{ kind: 'stars', fen: '8/8/8/8/8/8/8/4K3', stars: sq('d3 f5 h5'), prompt: 'Walk your king to every star, one step at a time.', done: 'Slow and steady!' }],
      },
      {
        id: 'c1-knight',
        title: 'The knight',
        intro: 'The knight moves in an L: two squares one way, then one square to the side. It is the only piece that can jump over others.',
        exercises: [
          {
            kind: 'stars',
            fen: '8/8/8/8/8/8/PPPPPPPP/1N6',
            stars: sq('c3 d5 f6'),
            fixed: sq('a2 b2 c2 d2 e2 f2 g2 h2'),
            prompt: 'Jump your knight over the pawns and collect the stars.',
            hint: 'From b1, an L-shape reaches c3.',
            done: 'Hop, hop, hop!',
          },
        ],
      },
      {
        id: 'c1-pawn',
        title: 'The pawn',
        intro:
          'Pawns move straight forward, one square at a time. On its very first move, a pawn may move two squares. Pawns never move backward. If one reaches the far side, it turns into a queen (or another piece)!',
        exercises: [
          {
            kind: 'stars',
            fen: '8/8/8/8/8/8/4P3/8',
            stars: sq('e4 e8'),
            prompt: 'Walk your pawn all the way up the board.',
            hint: 'On its first move, a pawn can jump two squares.',
            done: 'Promotion! Your pawn made it to the end and became a new piece.',
          },
        ],
      },
    ],
  },
  {
    id: 'c2',
    n: 2,
    title: 'Capturing',
    blurb: 'How to take pieces, what they are worth, and how to spot free ones.',
    lessons: [
      {
        id: 'c2-take',
        title: 'Taking pieces',
        intro: 'You capture by moving onto a square with an enemy piece. It leaves the board. Pieces capture the same way they move.',
        exercises: [
          { kind: 'stars', fen: '4p3/8/8/p3p3/8/8/8/R7', stars: sq('a5 e5 e8'), prompt: 'Capture all my pawns with your rook.', done: 'Gobbled them all up!' },
          { kind: 'stars', fen: '8/8/5p2/3p4/8/2p5/8/1N6', stars: sq('c3 d5 f6'), prompt: 'Now capture them with your knight.', done: 'Great jumping!' },
        ],
      },
      {
        id: 'c2-pawn',
        title: 'Pawns capture diagonally',
        intro: "Pawns are special. They move straight ahead, but they capture one square diagonally forward. They can't capture straight ahead.",
        exercises: [
          {
            kind: 'stars',
            fen: '8/8/8/2r5/3b4/3pn3/3P4/8',
            stars: sq('e3 d4 c5'),
            prompt: "Your pawn is blocked by mine, but it can still capture. Take the pieces with stars.",
            hint: 'Pawns capture one square diagonally forward. Start with the knight.',
            done: 'Zig, zag, zig. That pawn earned its lunch.',
          },
        ],
      },
      {
        id: 'c2-values',
        title: 'What pieces are worth',
        intro: 'Pieces have a rough value in points: pawn 1, knight 3, bishop 3, rook 5, queen 9. The king has no value because it can never be traded: if it\'s trapped, the game is over.',
        exercises: [
          { kind: 'quiz', prompt: 'Which piece is worth the most (not counting the king)?', options: ['Rook', 'Queen', 'Knight', 'Bishop'], answer: 1, why: 'The queen is worth about 9: a rook is 5, knights and bishops 3, and a pawn 1.' },
          {
            kind: 'quiz',
            prompt: 'You can take my knight (3) with your queen (9), but then my pawn takes your queen. Good idea?',
            options: ['Yes, I win a knight', 'No, I lose my queen for a knight'],
            answer: 1,
            why: 'You would give away 9 points to win 3. Only capture when you come out ahead, or even.',
          },
          {
            kind: 'quiz',
            prompt: 'Which trade is good for you?',
            options: ['Your rook for my bishop', 'Your bishop for my rook', 'Your queen for my knight'],
            answer: 1,
            why: 'A rook (5) is worth more than a bishop (3), so getting my rook for your bishop wins you 2 points.',
          },
        ],
      },
      {
        id: 'c2-free',
        title: 'Free pieces',
        intro: 'A piece is free when you can take it and nothing can take back. Before every move, look for free pieces. Grabbing them is how games are won!',
        exercises: [
          { kind: 'move', fen: '4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1', goal: { type: 'capture-free' }, solution: 'd1d5', prompt: 'My knight is unprotected. Take it!', hint: 'Your queen can reach it in a straight line.' },
          {
            kind: 'move',
            fen: '4k3/8/3p4/4p1b1/8/5N2/8/4K3 w - - 0 1',
            goal: { type: 'capture-free' },
            solution: 'f3g5',
            prompt: 'Your knight can take two things. One is free, one is protected. Take the free one.',
            hint: 'The pawn on e5 is guarded by the pawn on d6.',
          },
          { kind: 'move', fen: '4k3/8/8/2q5/3P4/8/8/4K3 w - - 0 1', goal: { type: 'capture-free' }, solution: 'd4c5', prompt: 'Something big is up for grabs. Find it.', hint: 'Pawns capture diagonally.' },
        ],
      },
    ],
  },
  {
    id: 'c3',
    n: 3,
    title: 'Defending your pieces',
    blurb: "Spot attacks, keep your pieces safe, and get your king out of check.",
    lessons: [
      {
        id: 'c3-attacked',
        title: 'Spot the attack',
        intro: "Before every move, ask: is one of my pieces attacked? If an attacked piece isn't protected, it can be taken for free.",
        exercises: [
          {
            kind: 'quiz',
            fen: '4k3/8/8/7b/8/5N2/7P/R3K3 w - - 0 1',
            prompt: 'Look at the board. Which of your pieces is in danger?',
            options: ['The knight on f3', 'The rook on a1', 'The pawn on h2'],
            answer: 0,
            why: 'My bishop on h5 attacks your knight along the diagonal, and nothing protects it.',
          },
        ],
      },
      {
        id: 'c3-move',
        title: 'Move it to safety',
        intro: "One way to save an attacked piece: move it to a square where it can't be taken.",
        exercises: [
          { kind: 'move', fen: '4k3/8/8/7b/8/5N2/7P/R3K3 w - - 0 1', goal: { type: 'save', square: 'f3' }, solution: 'f3d4', prompt: 'My bishop is attacking your knight. Move it somewhere safe.', hint: 'Any knight move away from the diagonal works.' },
        ],
      },
      {
        id: 'c3-protect',
        title: 'Protect it',
        intro: 'Another way: guard your piece with another piece. Then if I take it, you take back, and I gain nothing.',
        exercises: [
          {
            kind: 'move',
            fen: '6k1/8/1b6/8/3N4/8/2P1P3/R6K w - - 0 1',
            goal: { type: 'defend', square: 'd4' },
            solution: 'c2c3',
            prompt: 'My bishop attacks your knight on d4. Keep the knight there, and protect it with another piece.',
            hint: 'A pawn move can guard it. Pawns protect the squares diagonally in front of them.',
          },
        ],
      },
      {
        id: 'c3-block',
        title: 'Block the attack',
        intro: 'Rooks, bishops and queens attack from far away. You can put a piece in between to block them.',
        exercises: [
          {
            kind: 'move',
            fen: '3rk3/8/8/8/8/8/5PPP/1N1Q2K1 w - - 0 1',
            goal: { type: 'block', square: 'd1' },
            solution: 'b1d2',
            prompt: 'My rook is attacking your queen down the d-file. Block it with your knight.',
            hint: 'Your knight can jump to d2.',
          },
        ],
      },
      {
        id: 'c3-check',
        title: 'Getting out of check',
        intro: 'When your king is in check, you must get out of check right away. There are three ways: move the king, block the check, or capture the piece giving check.',
        exercises: [
          { kind: 'move', fen: '4k3/8/8/8/1b6/8/8/1N2K2R w - - 0 1', goal: { type: 'escape', how: 'king' }, solution: 'e1f2', prompt: "You're in check from my bishop. Get out by moving your king.", hint: "Your king can't stay on the bishop's diagonal." },
          { kind: 'move', fen: '6k1/8/8/8/8/3B4/5PP1/r5K1 w - - 0 1', goal: { type: 'escape', how: 'block' }, solution: 'd3f1', prompt: 'Check from my rook! This time, block it with your bishop.', hint: 'Put the bishop on the first row, between my rook and your king.' },
          { kind: 'move', fen: '4k3/8/8/8/8/2N5/4r3/4K3 w - - 0 1', goal: { type: 'escape', how: 'capture' }, solution: 'c3e2', prompt: 'Check again! Now get out by capturing the piece giving check.', hint: 'Your knight can reach my rook.' },
        ],
      },
    ],
  },
  {
    id: 'c4',
    n: 4,
    title: 'Check and checkmate',
    blurb: 'How to trap the king and win the game, and how not to stalemate.',
    lessons: [
      {
        id: 'c4-check',
        title: 'Giving check',
        intro: 'Check means you are attacking the king. The other player has to deal with it right away.',
        exercises: [
          { kind: 'move', fen: '4k3/8/8/8/8/8/8/R5K1 w - - 0 1', goal: { type: 'check' }, solution: 'a1a8', prompt: 'Put my king in check with your rook.', hint: 'Line your rook up with my king.' },
          { kind: 'move', fen: '4k3/8/8/8/4N3/8/8/6K1 w - - 0 1', goal: { type: 'check' }, solution: 'e4d6', prompt: 'Now give check with your knight.', hint: 'Which squares would let the knight jump onto my king next?' },
        ],
      },
      {
        id: 'c4-mate1',
        title: 'Checkmate in one',
        intro: "Checkmate is a check the king can't escape: it can't move to a safe square, nothing can block, and the attacker can't be taken. That wins the game!",
        exercises: [
          { kind: 'move', fen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', goal: { type: 'mate' }, solution: 'd1d8', prompt: 'My king is stuck behind its own pawns. Checkmate it in one move.', hint: 'Your rook can reach my back row.' },
          { kind: 'move', fen: 'k7/8/1K6/8/8/8/8/7Q w - - 0 1', goal: { type: 'mate' }, solution: 'h1b7', prompt: 'Your king guards the squares next to mine. Find a queen move that checkmates.', hint: 'Look at the long diagonal, or the top row.' },
          { kind: 'move', fen: '7k/R7/8/8/8/8/8/1R4K1 w - - 0 1', goal: { type: 'mate' }, solution: 'b1b8', prompt: 'Your rook on a7 blocks my escape row. Use the other rook to finish.', hint: 'Check me along the top row.' },
        ],
      },
      {
        id: 'c4-patterns',
        title: 'Famous checkmates',
        intro: 'Some checkmates happen again and again. Learn them and you will spot them in your games.',
        exercises: [
          {
            kind: 'move',
            fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
            goal: { type: 'mate' },
            solution: 'h5f7',
            prompt: "This is the famous Scholar's Mate. The pawn on f7 is only guarded by my king. Checkmate!",
            hint: 'Your queen and bishop both aim at f7.',
            done: "That's Scholar's Mate. Now you know to watch for it when you play Black, too.",
          },
          { kind: 'move', fen: '7k/8/6K1/8/8/8/8/2Q5 w - - 0 1', goal: { type: 'mate' }, solution: 'c1c8', prompt: 'Your king is right in front of mine. Finish with your queen.', hint: 'Check along the top row.' },
        ],
      },
      {
        id: 'c4-stalemate',
        title: "Don't stalemate!",
        intro: "If it's a player's turn, they are not in check, and they have no legal move, that's stalemate: a draw. When you're winning, leave the king a square, or checkmate it.",
        exercises: [
          {
            kind: 'quiz',
            fen: 'k7/2Q5/1K6/8/8/8/8/8 b - - 0 1',
            prompt: "It's my turn (Black). My king isn't in check, but every square it could go to is attacked. What is this?",
            options: ['Checkmate: you win', 'Stalemate: a draw'],
            answer: 1,
            why: "My king isn't attacked, so it's not checkmate. With no legal moves, it's stalemate, and the game is a draw.",
          },
          { kind: 'move', fen: 'k7/8/1K6/8/8/8/8/2Q5 w - - 0 1', goal: { type: 'mate' }, solution: 'c1c8', prompt: 'Checkmate me, but careful: some queen moves here are stalemate!', hint: 'Give check. Qc7 would leave me with no moves but no check.' },
        ],
      },
      {
        id: 'c4-ladder',
        title: 'Checkmate with two rooks',
        intro: 'With two rooks you can walk the king to the edge like a ladder: one rook cuts off a row, the other checks on the next row. Then swap.',
        exercises: [{ kind: 'play', fen: '8/8/8/4k3/8/8/8/R3K2R w - - 0 1', goal: 'mate', prompt: "Checkmate my king. I'll run away as well as I can!", hint: 'Keep your rooks far from my king so it cannot attack them.', done: 'Ladder mate! Rung by rung.' }],
      },
      {
        id: 'c4-queen',
        title: 'Checkmate with a queen',
        intro: "A queen and king can always checkmate a lone king. Use the queen to shrink the king's box, then bring your king close to help. Watch out for stalemate!",
        exercises: [{ kind: 'play', fen: '8/8/8/4k3/8/8/8/3QK3 w - - 0 1', goal: 'mate', prompt: 'Checkmate my king with your queen and king.', hint: "Move your queen a knight's jump away from my king to box it in.", done: 'You checkmated with a queen. That is a big milestone!' }],
      },
      {
        id: 'c4-rook',
        title: 'Checkmate with a rook',
        intro: 'The trickiest one. Use the rook to cut my king off, walk your king closer, and push mine to the edge. Then check along the edge.',
        exercises: [{ kind: 'play', fen: '8/8/8/4k3/8/8/8/R3K3 w - - 0 1', goal: 'mate', prompt: 'Checkmate my king with your rook and king.', hint: 'Your king has to help: walk it toward mine.', done: 'Rook checkmate done. That takes real skill!' }],
      },
    ],
  },
  {
    id: 'c5',
    n: 5,
    title: 'Openings',
    blurb: 'How to start a game: take the center, develop your pieces, castle.',
    lessons: [
      {
        id: 'c5-center',
        title: 'Take the center',
        intro: 'The four middle squares (d4, e4, d5, e5) matter most. Pieces in the middle reach more of the board.',
        exercises: [
          { kind: 'move', fen: START, goal: { type: 'center' }, solution: 'e2e4', prompt: 'Start the game by pushing a middle pawn two squares.', hint: 'The pawns in front of your king and queen.' },
          {
            kind: 'quiz',
            prompt: 'Why is the center so important?',
            options: ['Pieces in the middle reach more squares', 'It is closer to the enemy king', 'It does not matter much'],
            answer: 0,
            why: 'A knight in the middle can reach 8 squares. In a corner, only 2!',
          },
        ],
      },
      {
        id: 'c5-develop',
        title: 'Bring out your pieces',
        intro: 'Get your knights and bishops off the back row early, so they join the game. This is called developing.',
        exercises: [
          { kind: 'move', fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', goal: { type: 'develop' }, solution: 'g1f3', prompt: 'Bring out a knight or a bishop.', hint: 'Knights love f3 and c3.' },
          { kind: 'move', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', goal: { type: 'develop' }, solution: 'f1c4', prompt: 'Now bring out another piece.', hint: 'Your bishop on f1 has open diagonals now.' },
        ],
      },
      {
        id: 'c5-castle',
        title: 'Castle early',
        intro:
          'Castling moves your king two squares toward a rook, and the rook hops to the other side of the king. It hides your king and brings a rook out in one move. You can only castle if neither piece has moved, nothing is between them, and the king is not in check.',
        exercises: [
          { kind: 'move', fen: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', goal: { type: 'castle' }, solution: 'e1g1', prompt: 'Castle your king to safety.', hint: 'Drag your king two squares toward the rook on h1.' },
          { kind: 'quiz', prompt: 'Can you castle while your king is in check?', options: ['Yes', 'No'], answer: 1, why: "You can't castle out of check, through an attacked square, or into check." },
        ],
      },
      {
        id: 'c5-mistakes',
        title: 'Opening mistakes to avoid',
        intro: 'A few habits cost beginners lots of games. Here are the big ones.',
        exercises: [
          {
            kind: 'quiz',
            prompt: 'Should you bring your queen out very early?',
            options: ["Yes, she's the strongest piece", 'Usually not: she gets chased around'],
            answer: 1,
            why: 'An early queen gets attacked by smaller pieces, and you lose time moving her again and again.',
          },
          {
            kind: 'quiz',
            prompt: 'In the opening, is it good to move the same piece over and over?',
            options: ['Yes', 'No, bring out new pieces instead'],
            answer: 1,
            why: 'Every move spent on the same piece is a move your other pieces sit at home.',
          },
        ],
      },
      {
        id: 'c5-italian',
        title: 'Learn an opening: the Italian Game',
        intro: 'The Italian Game is a classic first opening. It follows all the rules: center, develop, castle.',
        exercises: [
          {
            kind: 'line',
            fen: START,
            moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'e1g1'],
            steps: [
              'Push your e-pawn two squares.',
              'Bring your knight to f3. It attacks my pawn on e5.',
              'Bring your bishop to c4, aiming at my weak f7 square.',
              'Castle to keep your king safe.',
            ],
            prompt: "Let's play the Italian Game. Follow my lead.",
            done: "That's the Italian Game! Center, develop, castle: all in a few moves.",
          },
        ],
      },
      {
        id: 'c5-good',
        title: 'Your turn: find a good move',
        intro: 'Now try it yourself. Any good move counts, and the engine will check it.',
        exercises: [
          { kind: 'good', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', maxLoss: 40, opening: true, prompt: 'Play any good move here. Think: center, develop, castle.', hint: 'Developing a piece is a great start.' },
          { kind: 'good', fen: 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3', maxLoss: 40, opening: true, prompt: 'One more. Find a good move for White.', hint: 'Which pieces are still at home?' },
        ],
      },
    ],
  },
  {
    id: 'c6',
    n: 6,
    title: 'Tactics: winning tricks',
    blurb: 'Forks, pins and skewers: the tricks that win pieces.',
    lessons: [
      {
        id: 'c6-fork',
        title: 'The fork',
        intro: 'A fork is one piece attacking two at once. I can only save one of them!',
        exercises: [
          {
            kind: 'line',
            fen: 'r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1',
            moves: ['d5c7', 'e8e7', 'c7a8'],
            steps: ['Jump your knight to a square that attacks my king and my rook at once.', 'My king had to move. Now take the rook!'],
            prompt: 'Knights are great at forks. Find one.',
            hint: 'Look at c7.',
            done: 'A royal fork: check plus a rook. You won a whole rook!',
          },
          {
            kind: 'move',
            fen: '4k3/8/3b1n2/8/3PP3/8/8/4K3 w - - 0 1',
            goal: { type: 'exact', moves: ['e4e5'], why: 'That pawn push attacks both my bishop and my knight.' },
            solution: 'e4e5',
            prompt: 'Even a pawn can fork. Find the pawn move that attacks two of my pieces.',
            hint: 'Pawns attack diagonally forward.',
            done: 'Pawn fork! I can only save one of them.',
          },
        ],
      },
      {
        id: 'c6-pin',
        title: 'The pin',
        intro: "A pin is when a piece can't move without exposing something more valuable behind it. If the thing behind is the king, the piece can't move at all.",
        exercises: [
          {
            kind: 'move',
            fen: '4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1',
            goal: { type: 'exact', moves: ['f1b5'], why: 'Now my knight is stuck in front of my king.' },
            solution: 'f1b5',
            prompt: 'Pin my knight to my king with your bishop.',
            hint: 'Line your bishop up with my knight and my king on one diagonal.',
            done: "Pinned! My knight can't move, or my king would be in check.",
          },
          { kind: 'quiz', prompt: 'Can a piece that is pinned to its own king move off the line?', options: ['Yes', 'No'], answer: 1, why: 'Moving it would put its own king in check, which is never allowed.' },
        ],
      },
      {
        id: 'c6-skewer',
        title: 'The skewer',
        intro: 'A skewer is a pin backwards: you attack a valuable piece, it moves away, and you take the piece behind it.',
        exercises: [
          {
            kind: 'line',
            fen: '2k4q/8/8/8/8/8/8/R5K1 w - - 0 1',
            moves: ['a1a8', 'c8d7', 'a8h8'],
            steps: ['Check my king along the top row. My queen is hiding behind it.', 'My king stepped away. Take the queen!'],
            prompt: 'Skewer my king and queen with your rook.',
            hint: 'Your rook can reach the top row.',
            done: 'Skewered! You won my queen.',
          },
        ],
      },
      {
        id: 'c6-double',
        title: 'Double attack with the queen',
        intro: 'The queen moves in eight directions, so she can often attack two things at once, like the king and a loose piece.',
        exercises: [
          {
            kind: 'line',
            fen: '6k1/3p4/8/b7/8/8/8/3Q2K1 w - - 0 1',
            moves: ['d1d5', 'g8h8', 'd5a5'],
            steps: ['Find a queen move that checks my king and attacks my bishop.', 'My king moved. Collect the bishop!'],
            prompt: 'My bishop is loose. Use a check to win it.',
            hint: 'From d5, your queen sees both g8 and a5.',
            done: 'Check and grab. That is the double attack.',
          },
        ],
      },
    ],
  },
];

export const ALL_LESSONS: { course: Course; lesson: Lesson; index: number }[] = COURSES.flatMap((course) =>
  course.lessons.map((lesson, index) => ({ course, lesson, index })),
);

export function findLesson(id: string) {
  return ALL_LESSONS.find((l) => l.lesson.id === id);
}

/** The lesson after `id`, across courses. */
export function nextLesson(id: string) {
  const i = ALL_LESSONS.findIndex((l) => l.lesson.id === id);
  return i >= 0 ? ALL_LESSONS[i + 1] : undefined;
}

/* ================= star exercises: free movement ================= */

export type Placement = Map<Square, PieceCode>;

const FILES = 'abcdefgh';

export function placementFromFen(fen: string): Placement {
  const out: Placement = new Map();
  fen
    .split(' ')[0]
    .split('/')
    .forEach((row, i) => {
      let f = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) {
          f += +ch;
          continue;
        }
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        out.set(`${FILES[f]}${8 - i}` as Square, `${color}${ch.toLowerCase()}` as PieceCode);
        f++;
      }
    });
  return out;
}

export function placementToFen(p: Placement): string {
  const rows: string[] = [];
  for (let r = 8; r >= 1; r--) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const code = p.get(`${FILES[f]}${r}` as Square);
      if (!code) {
        empty++;
        continue;
      }
      if (empty) row += empty;
      empty = 0;
      row += code[0] === 'w' ? code[1].toUpperCase() : code[1];
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return `${rows.join('/')} w - - 0 1`;
}

const at = (f: number, r: number) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? (`${FILES[f]}${r + 1}` as Square) : null);
const LINES: Record<'r' | 'b', [number, number][]> = {
  r: [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ],
  b: [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ],
};
const JUMPS: [number, number][] = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];
const STEPS: [number, number][] = [...LINES.r, ...LINES.b];

/** Where the piece on `from` can go on this board (no check rules, captures allowed). */
export function freeDests(p: Placement, from: Square): Square[] {
  const code = p.get(from);
  if (!code) return [];
  const color = code[0] as Color;
  const type = code[1] as PieceSymbol;
  const f0 = from.charCodeAt(0) - 97;
  const r0 = from.charCodeAt(1) - 49;
  const out: Square[] = [];
  const canLand = (s: Square) => {
    const there = p.get(s);
    return !there || there[0] !== color;
  };
  if (type === 'r' || type === 'b' || type === 'q') {
    const dirs = type === 'q' ? STEPS : LINES[type];
    for (const [df, dr] of dirs) {
      for (let k = 1; k < 8; k++) {
        const s = at(f0 + df * k, r0 + dr * k);
        if (!s) break;
        const there = p.get(s);
        if (!there) out.push(s);
        else {
          if (there[0] !== color) out.push(s);
          break;
        }
      }
    }
  } else if (type === 'n' || type === 'k') {
    for (const [df, dr] of type === 'n' ? JUMPS : STEPS) {
      const s = at(f0 + df, r0 + dr);
      if (s && canLand(s)) out.push(s);
    }
  } else {
    const dir = color === 'w' ? 1 : -1;
    const one = at(f0, r0 + dir);
    if (one && !p.get(one)) {
      out.push(one);
      const two = at(f0, r0 + 2 * dir);
      if ((color === 'w' ? r0 === 1 : r0 === 6) && two && !p.get(two)) out.push(two);
    }
    for (const df of [-1, 1]) {
      const s = at(f0 + df, r0 + dir);
      const there = s ? p.get(s) : undefined;
      if (s && there && there[0] !== color) out.push(s);
    }
  }
  return out;
}

/** Plays a free move. A pawn reaching the last row becomes `promo` (a queen by default). */
export function freeMove(p: Placement, from: Square, to: Square, promo: PieceSymbol = 'q'): Placement {
  const next = new Map(p);
  const code = next.get(from)!;
  next.delete(from);
  const last = code[0] === 'w' ? '8' : '1';
  next.set(to, code[1] === 'p' && to[1] === last ? (`${code[0]}${promo}` as PieceCode) : code);
  return next;
}

/** Fewest moves that collect every star, as a list of moves (null when it can't be done within `limit`). */
export function solveStars(p: Placement, stars: Square[], fixed: Square[] = [], limit = 14): { from: Square; to: Square }[] | null {
  const key = (pl: Placement, left: Square[]) => `${placementToFen(pl)}|${left.join(',')}`;
  type Node = { pl: Placement; left: Square[]; path: { from: Square; to: Square }[] };
  let frontier: Node[] = [{ pl: p, left: [...stars].sort(), path: [] }];
  const seen = new Set([key(p, frontier[0].left)]);
  if (!stars.length) return [];
  for (let depth = 0; depth < limit && frontier.length; depth++) {
    const next: Node[] = [];
    for (const n of frontier) {
      for (const [from, code] of n.pl) {
        if (code[0] !== 'w' || fixed.includes(from)) continue;
        for (const to of freeDests(n.pl, from)) {
          const pl = freeMove(n.pl, from, to);
          const left = n.left.filter((s) => s !== to);
          const path = [...n.path, { from, to }];
          if (!left.length) return path;
          const k = key(pl, left);
          if (seen.has(k)) continue;
          seen.add(k);
          next.push({ pl, left, path });
        }
      }
    }
    frontier = next;
  }
  return null;
}

/* ================= goals for real positions ================= */

function findMove(chess: Chess, uci: string): Move | null {
  const { from, to, promotion } = parseUci(uci);
  return (
    chess
      .moves({ verbose: true })
      .find((m) => m.from === from && m.to === to && (!promotion || m.promotion === promotion)) ?? null
  );
}

/** A winning capture the opponent has on `square` after the move, if any. */
function captureOn(fen: string, square: Square, by: Color) {
  return threatsBy(fen, by).find((t) => !t.mate && t.move.to === square);
}

/** Does `uci` in `fen` meet `goal`? With a short reason either way, said to the player. */
export function checkGoal(fen: string, uci: string, goal: Goal): { ok: boolean; why: string } {
  const chess = new Chess(fen);
  const m = findMove(chess, uci);
  if (!m) return { ok: false, why: "That move isn't allowed here." };
  const me = chess.turn();
  const opp = other(me);
  const after = new Chess(m.after);
  switch (goal.type) {
    case 'mate': {
      if (after.isCheckmate()) return { ok: true, why: 'Checkmate! My king is in check and has nowhere to go.' };
      if (after.isStalemate()) return { ok: false, why: "Oops, that's stalemate: I have no legal move, but I'm not in check. That would be a draw!" };
      if (after.inCheck()) {
        const run = after.moves({ verbose: true }).find((x) => x.piece === 'k');
        return { ok: false, why: run ? `That's check, but my king can escape to ${run.to}.` : "That's check, but I can get out of it." };
      }
      return { ok: false, why: "That's not even check. Look for a move that attacks my king." };
    }
    case 'check':
      return after.inCheck()
        ? { ok: true, why: 'Check! My king is under attack.' }
        : { ok: false, why: "That doesn't attack my king. Line a piece up with it." };
    case 'capture-free': {
      if (!m.captured) return { ok: false, why: 'Look for a capture.' };
      const gain = seeCapture(fen, m);
      if (gain >= 1) return { ok: true, why: `You won my ${NAME[m.captured]} for free!` };
      const back = after
        .moves({ verbose: true })
        .filter((x) => x.to === m.to && x.captured)
        .sort((a, b) => VALUE[a.piece] - VALUE[b.piece])[0];
      return { ok: false, why: `That ${NAME[m.captured]} is protected${back ? `: my ${NAME[back.piece]} takes back` : ''}, and you lose more than you win.` };
    }
    case 'save': {
      const piece = chess.get(goal.square);
      const now = m.from === goal.square ? m.to : goal.square;
      const name = piece ? NAME[piece.type] : 'piece';
      const hit = captureOn(m.after, now, opp);
      if (hit) return { ok: false, why: `Your ${name} can still be taken by my ${NAME[hit.move.piece]}.` };
      const before = new Set(threatsBy(fen, opp).filter((t) => !t.mate).map((t) => t.move.to));
      const fresh = threatsBy(m.after, opp).find((t) => !t.mate && t.gain >= 2 && !before.has(t.move.to));
      if (fresh) return { ok: false, why: `That saves it, but now your ${NAME[fresh.move.captured!]} on ${fresh.move.to} can be taken.` };
      return { ok: true, why: `Your ${name} is safe now.` };
    }
    case 'defend': {
      const piece = chess.get(goal.square);
      const name = piece ? NAME[piece.type] : 'piece';
      if (m.from === goal.square) return { ok: false, why: `Moving it away works too, but this time keep your ${name} there and guard it with another piece.` };
      if (captureOn(m.after, goal.square, opp)) return { ok: false, why: `Your ${name} still isn't protected.` };
      return { ok: true, why: `Protected! If I take your ${name}, you take back.` };
    }
    case 'block': {
      const piece = chess.get(goal.square);
      const name = piece ? NAME[piece.type] : 'piece';
      if (m.from === goal.square) return { ok: false, why: `Moving your ${name} works too, but this time put another piece in the way.` };
      const attackers = chess.attackers(goal.square, opp);
      const still = after.attackers(goal.square, opp);
      const blocked = attackers.length > 0 && attackers.every((a) => !still.includes(a));
      if (m.captured && attackers.includes(m.to)) return { ok: false, why: 'Capturing works too, but this time block the attack.' };
      if (!blocked) return { ok: false, why: `My piece can still reach your ${name}. Put something in between.` };
      if (captureOn(m.after, m.to, opp)) return { ok: false, why: `That blocks it, but your ${NAME[m.piece]} can be taken for free on ${m.to}.` };
      return { ok: true, why: `Blocked! My piece can't reach your ${name} anymore.` };
    }
    case 'escape': {
      const king = chess.findPiece({ type: 'k', color: me })[0];
      const checkers = chess.attackers(king, opp);
      const how = m.captured && checkers.includes(m.to) ? 'capture' : m.piece === 'k' ? 'king' : 'block';
      if (how === goal.how) {
        const hit = m.piece === 'k' ? undefined : captureOn(m.after, m.to, opp);
        if (hit) return { ok: false, why: `That gets you out of check, but my ${NAME[hit.move.piece]} can take your ${NAME[m.piece]} for free.` };
        return { ok: true, why: 'Out of check!' };
      }
      const want = { king: 'move your king', block: 'block the check', capture: 'capture the piece giving check' }[goal.how];
      return { ok: false, why: `That gets you out of check, but this time ${want}.` };
    }
    case 'castle':
      return m.isKingsideCastle() || m.isQueensideCastle()
        ? { ok: true, why: 'Castled! Your king is tucked away and your rook is ready.' }
        : { ok: false, why: 'Castling is a king move: drag your king two squares toward the rook.' };
    case 'develop': {
      const home = me === 'w' ? '1' : '8';
      if ((m.piece !== 'n' && m.piece !== 'b') || m.from[1] !== home) return { ok: false, why: 'Move a knight or a bishop off the back row.' };
      const hit = captureOn(m.after, m.to, opp);
      if (hit) return { ok: false, why: `Good idea, but my ${NAME[hit.move.piece]} can take it on ${m.to}.` };
      return { ok: true, why: `Your ${NAME[m.piece]} is in the game now.` };
    }
    case 'center':
      return m.piece === 'p' && ['d4', 'e4', 'd5', 'e5'].includes(m.to)
        ? { ok: true, why: 'Your pawn grabs a middle square.' }
        : { ok: false, why: 'Push the pawn in front of your king or queen into the middle.' };
    case 'exact':
      return goal.moves.includes(uci)
        ? { ok: true, why: goal.why ?? 'Exactly right!' }
        : { ok: false, why: m.san.includes('+') ? 'Check is tempting, but there is something better.' : 'Not this one. Try again!' };
  }
}

/**
 * Opening rules of thumb a beginner should follow: the reason a move breaks one,
 * or null when it's fine by them (the engine still has the last word).
 */
export function openingRule(fen: string, uci: string): string | null {
  const chess = new Chess(fen);
  const m = findMove(chess, uci);
  if (!m) return "That move isn't allowed here.";
  if (m.isKingsideCastle() || m.isQueensideCastle()) return null;
  if (m.captured) return null;
  if (m.piece === 'k') return 'Walking your king around in the opening puts it in danger, and it can never castle after that. Castle instead.';
  if (m.piece === 'q') return "Bringing your queen out early isn't a good idea: my knights and bishops can chase her around and gain time.";
  if (m.piece === 'r') return 'Rooks come into the game later, once the pieces in front of them have moved. Castling brings one out for you.';
  if (m.piece === 'p' && 'abgh'.includes(m.from[0])) return "Pawns on the edge don't help in the opening: they don't fight for the center or let your pieces out.";
  const home = chess.turn() === 'w' ? '1' : '8';
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] !== home) {
    const waiting = chess
      .board()
      .flat()
      .some((p) => p && p.color === chess.turn() && (p.type === 'n' || p.type === 'b') && p.square[1] === home);
    if (waiting) return "That piece has already moved. Bring out one that's still at home first.";
  }
  return null;
}

/** Short task for the banner above the board. */
export function taskLabel(ex: Exercise): string {
  switch (ex.kind) {
    case 'stars':
      return 'Collect all the stars';
    case 'quiz':
      return 'Answer the question';
    case 'line':
      return 'Play the moves';
    case 'play':
      return 'Checkmate my king';
    case 'good':
      return 'Find a good move';
    case 'move':
      return {
        mate: 'Find the checkmate',
        check: 'Give a check',
        'capture-free': 'Take the free piece',
        save: 'Save your piece',
        defend: 'Protect your piece',
        block: 'Block the attack',
        escape: 'Get out of check',
        castle: 'Castle your king',
        develop: 'Bring out a piece',
        center: 'Take the center',
        exact: 'Find the best move',
      }[ex.goal.type];
  }
}

/** 3 stars with no slips, 2 with a couple, 1 otherwise. */
export function starsFor(slips: number): 1 | 2 | 3 {
  return slips === 0 ? 3 : slips <= 2 ? 2 : 1;
}

/** All lessons in course order, for the tests and the "up next" pick. */
export const LESSON_IDS = ALL_LESSONS.map((l) => l.lesson.id);

/** Captures (for wrong-answer feedback) the player could still win with. */
export { winningCaptures };

/**
 * A lone king's defence without the engine: take a piece if it can, otherwise
 * run toward the middle and keep as many squares as possible.
 */
export function fallbackDefense(fen: string): string | null {
  const chess = new Chess(fen);
  const moves = chess.moves({ verbose: true });
  if (!moves.length) return null;
  const score = (m: Move) => {
    if (m.captured) return 1000 + VALUE[m.captured];
    const after = new Chess(m.after);
    const f = m.to.charCodeAt(0) - 97;
    const r = m.to.charCodeAt(1) - 49;
    const center = -(Math.abs(3.5 - f) + Math.abs(3.5 - r));
    // Mobility from the defender's side: count its replies with the turn passed back.
    const parts = m.after.split(' ');
    parts[1] = chess.turn();
    parts[3] = '-';
    let room = 0;
    try {
      room = new Chess(parts.join(' ')).moves().length;
    } catch {
      room = 0;
    }
    return (after.inCheck() ? 5 : 0) + center * 2 + room;
  };
  return moves.map((m) => ({ m, s: score(m) })).sort((a, b) => b.s - a.s)[0].m.lan;
}
