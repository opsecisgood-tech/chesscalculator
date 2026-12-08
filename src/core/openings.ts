/** A compact opening book: enough to name common openings and mark "book" moves. */
import { Chess } from 'chess.js';
import { fenKey } from './chessutil';

const LINES: [string, string][] = [
  ["King's Pawn Opening", 'e4'],
  ["Queen's Pawn Opening", 'd4'],
  ['English Opening', 'c4'],
  ['Réti Opening', 'Nf3'],
  ["Bird's Opening", 'f4'],
  ['Nimzo-Larsen Attack', 'b3'],
  ['Polish Opening', 'b4'],
  ['Grob Opening', 'g4'],
  ["Van 't Kruijs Opening", 'e3'],
  ['Mieses Opening', 'd3'],
  ['Hungarian Opening', 'g3'],
  ['Sicilian Defense', 'e4 c5'],
  ['Sicilian Defense: Open', 'e4 c5 Nf3 d6 d4'],
  ['Sicilian Defense: Najdorf Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'],
  ['Sicilian Defense: Dragon Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'],
  ['Sicilian Defense: Classical Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6'],
  ['Sicilian Defense: Scheveningen Variation', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 e6'],
  ['Sicilian Defense: Sveshnikov Variation', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5'],
  ['Sicilian Defense: Kalashnikov Variation', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 e5 Nb5 d6'],
  ['Sicilian Defense: Accelerated Dragon', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6'],
  ['Sicilian Defense: Hyperaccelerated Dragon', 'e4 c5 Nf3 g6'],
  ['Sicilian Defense: Taimanov Variation', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6'],
  ['Sicilian Defense: Kan Variation', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6'],
  ['Sicilian Defense: Four Knights Variation', 'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nf6 Nc3 Nc6'],
  ['Sicilian Defense: Alapin Variation', 'e4 c5 c3'],
  ['Sicilian Defense: Closed', 'e4 c5 Nc3'],
  ['Sicilian Defense: Grand Prix Attack', 'e4 c5 Nc3 Nc6 f4'],
  ['Sicilian Defense: McDonnell Attack', 'e4 c5 f4'],
  ['Sicilian Defense: Smith-Morra Gambit', 'e4 c5 d4 cxd4 c3'],
  ['Sicilian Defense: Rossolimo Variation', 'e4 c5 Nf3 Nc6 Bb5'],
  ['Sicilian Defense: Moscow Variation', 'e4 c5 Nf3 d6 Bb5+'],
  ['French Defense', 'e4 e6'],
  ['French Defense: Advance Variation', 'e4 e6 d4 d5 e5'],
  ['French Defense: Exchange Variation', 'e4 e6 d4 d5 exd5'],
  ['French Defense: Tarrasch Variation', 'e4 e6 d4 d5 Nd2'],
  ['French Defense: Winawer Variation', 'e4 e6 d4 d5 Nc3 Bb4'],
  ['French Defense: Classical Variation', 'e4 e6 d4 d5 Nc3 Nf6'],
  ['French Defense: Rubinstein Variation', 'e4 e6 d4 d5 Nc3 dxe4'],
  ['Caro-Kann Defense', 'e4 c6'],
  ['Caro-Kann Defense: Advance Variation', 'e4 c6 d4 d5 e5'],
  ['Caro-Kann Defense: Exchange Variation', 'e4 c6 d4 d5 exd5 cxd5'],
  ['Caro-Kann Defense: Panov Attack', 'e4 c6 d4 d5 exd5 cxd5 c4'],
  ['Caro-Kann Defense: Classical Variation', 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5'],
  ['Caro-Kann Defense: Fantasy Variation', 'e4 c6 d4 d5 f3'],
  ['Caro-Kann Defense: Two Knights Attack', 'e4 c6 Nc3 d5 Nf3'],
  ['Pirc Defense', 'e4 d6 d4 Nf6 Nc3 g6'],
  ['Pirc Defense: Austrian Attack', 'e4 d6 d4 Nf6 Nc3 g6 f4'],
  ['Modern Defense', 'e4 g6'],
  ["Alekhine's Defense", 'e4 Nf6'],
  ['Scandinavian Defense', 'e4 d5'],
  ['Scandinavian Defense: Main Line', 'e4 d5 exd5 Qxd5 Nc3 Qa5'],
  ['Scandinavian Defense: Modern Variation', 'e4 d5 exd5 Nf6'],
  ["Owen's Defense", 'e4 b6'],
  ['Nimzowitsch Defense', 'e4 Nc6'],
  ["King's Pawn Game", 'e4 e5'],
  ["King's Knight Opening", 'e4 e5 Nf3'],
  ['Ruy Lopez', 'e4 e5 Nf3 Nc6 Bb5'],
  ['Ruy Lopez: Morphy Defense', 'e4 e5 Nf3 Nc6 Bb5 a6'],
  ['Ruy Lopez: Berlin Defense', 'e4 e5 Nf3 Nc6 Bb5 Nf6'],
  ['Ruy Lopez: Exchange Variation', 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6'],
  ['Ruy Lopez: Schliemann Defense', 'e4 e5 Nf3 Nc6 Bb5 f5'],
  ['Ruy Lopez: Closed', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7'],
  ['Ruy Lopez: Marshall Attack', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 O-O c3 d5'],
  ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4'],
  ['Italian Game: Giuoco Piano', 'e4 e5 Nf3 Nc6 Bc4 Bc5'],
  ['Italian Game: Giuoco Pianissimo', 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3'],
  ['Italian Game: Evans Gambit', 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4'],
  ['Italian Game: Hungarian Defense', 'e4 e5 Nf3 Nc6 Bc4 Be7'],
  ['Italian Game: Two Knights Defense', 'e4 e5 Nf3 Nc6 Bc4 Nf6'],
  ['Two Knights Defense: Fried Liver Attack', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7'],
  ['Two Knights Defense: Traxler Counterattack', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 Bc5'],
  ['Scotch Game', 'e4 e5 Nf3 Nc6 d4'],
  ['Scotch Gambit', 'e4 e5 Nf3 Nc6 d4 exd4 Bc4'],
  ['Three Knights Opening', 'e4 e5 Nf3 Nc6 Nc3'],
  ['Four Knights Game', 'e4 e5 Nf3 Nc6 Nc3 Nf6'],
  ['Ponziani Opening', 'e4 e5 Nf3 Nc6 c3'],
  ["Petrov's Defense", 'e4 e5 Nf3 Nf6'],
  ["Petrov's Defense: Classical Attack", 'e4 e5 Nf3 Nf6 Nxe5 d6'],
  ['Stafford Gambit', 'e4 e5 Nf3 Nf6 Nxe5 Nc6'],
  ['Philidor Defense', 'e4 e5 Nf3 d6'],
  ['Latvian Gambit', 'e4 e5 Nf3 f5'],
  ['Elephant Gambit', 'e4 e5 Nf3 d5'],
  ["King's Gambit", 'e4 e5 f4'],
  ["King's Gambit Accepted", 'e4 e5 f4 exf4'],
  ['Falkbeer Countergambit', 'e4 e5 f4 d5'],
  ['Vienna Game', 'e4 e5 Nc3'],
  ['Vienna Gambit', 'e4 e5 Nc3 Nf6 f4'],
  ["Bishop's Opening", 'e4 e5 Bc4'],
  ['Center Game', 'e4 e5 d4 exd4 Qxd4'],
  ['Danish Gambit', 'e4 e5 d4 exd4 c3'],
  ['Wayward Queen Attack', 'e4 e5 Qh5'],
  ["Queen's Pawn Game", 'd4 d5'],
  ["Queen's Pawn Game: Zukertort Variation", 'd4 d5 Nf3'],
  ["Queen's Gambit", 'd4 d5 c4'],
  ["Queen's Gambit Accepted", 'd4 d5 c4 dxc4'],
  ["Queen's Gambit Declined", 'd4 d5 c4 e6'],
  ["Queen's Gambit Declined: Exchange Variation", 'd4 d5 c4 e6 Nc3 Nf6 cxd5'],
  ['Slav Defense', 'd4 d5 c4 c6'],
  ['Semi-Slav Defense', 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6'],
  ['Albin Countergambit', 'd4 d5 c4 e5'],
  ['Chigorin Defense', 'd4 d5 c4 Nc6'],
  ['London System', 'd4 d5 Bf4'],
  ['London System', 'd4 Nf6 Bf4'],
  ['London System', 'd4 d5 Nf3 Nf6 Bf4'],
  ['Colle System', 'd4 d5 Nf3 Nf6 e3'],
  ['Jobava London System', 'd4 d5 Nc3 Nf6 Bf4'],
  ['Richter-Veresov Attack', 'd4 Nf6 Nc3 d5 Bg5'],
  ['Trompowsky Attack', 'd4 Nf6 Bg5'],
  ['Torre Attack', 'd4 Nf6 Nf3 e6 Bg5'],
  ['Indian Defense', 'd4 Nf6'],
  ["King's Indian Defense", 'd4 Nf6 c4 g6 Nc3 Bg7'],
  ["King's Indian Defense: Classical Variation", 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2'],
  ["King's Indian Defense: Sämisch Variation", 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 f3'],
  ['Grünfeld Defense', 'd4 Nf6 c4 g6 Nc3 d5'],
  ['Nimzo-Indian Defense', 'd4 Nf6 c4 e6 Nc3 Bb4'],
  ["Queen's Indian Defense", 'd4 Nf6 c4 e6 Nf3 b6'],
  ['Bogo-Indian Defense', 'd4 Nf6 c4 e6 Nf3 Bb4+'],
  ['Catalan Opening', 'd4 Nf6 c4 e6 g3'],
  ['Benoni Defense', 'd4 Nf6 c4 c5 d5'],
  ['Modern Benoni', 'd4 Nf6 c4 c5 d5 e6'],
  ['Benko Gambit', 'd4 Nf6 c4 c5 d5 b5'],
  ['Budapest Gambit', 'd4 Nf6 c4 e5'],
  ['Old Indian Defense', 'd4 Nf6 c4 d6'],
  ['Dutch Defense', 'd4 f5'],
  ['Dutch Defense: Leningrad Variation', 'd4 f5 c4 Nf6 g3 g6'],
  ['Staunton Gambit', 'd4 f5 e4'],
  ['Englund Gambit', 'd4 e5'],
  ['English Opening: Symmetrical Variation', 'c4 c5'],
  ['English Opening: Reversed Sicilian', 'c4 e5'],
  ['English Opening: Anglo-Indian Defense', 'c4 Nf6'],
  ['Réti Opening: Réti Gambit', 'Nf3 d5 c4'],
  ["King's Indian Attack", 'Nf3 d5 g3'],
];

interface Book {
  positions: Set<string>;
  names: Map<string, string>;
}

let book: Book | null = null;

function build(): Book {
  const positions = new Set<string>();
  const names = new Map<string, string>();
  const sorted = [...LINES].sort((a, b) => a[1].split(' ').length - b[1].split(' ').length);
  for (const [name, line] of sorted) {
    const chess = new Chess();
    positions.add(fenKey(chess.fen()));
    for (const san of line.split(' ')) {
      try {
        chess.move(san);
      } catch {
        console.warn(`Opening book: bad move ${san} in ${name}`);
        break;
      }
      positions.add(fenKey(chess.fen()));
    }
    const key = fenKey(chess.fen());
    if (!names.has(key)) names.set(key, name);
  }
  return { positions, names };
}

function getBook(): Book {
  return (book ??= build());
}

/** True when the position appears in the opening book. */
export function isBookPosition(fen: string): boolean {
  return getBook().positions.has(fenKey(fen));
}

/** Name of the opening for a game, from the most specific named position reached. */
export function openingName(fens: string[]): string | null {
  const { names } = getBook();
  for (let i = fens.length - 1; i >= 0; i--) {
    const n = names.get(fenKey(fens[i]));
    if (n) return n;
  }
  return null;
}
