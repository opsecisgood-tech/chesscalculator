import { describe, expect, it } from 'vitest';
import { answer, buildMessages, detectIntent, factSheet, gameLog, sentence, tidyReply, verdict, type ChatContext, type LogEntry } from '../src/core/chat';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function ctx(over: Partial<ChatContext> = {}): ChatContext {
  return {
    view: 'play',
    fen: START,
    side: 'w',
    log: [],
    best: null,
    score: null,
    opening: null,
    last: null,
    reply: null,
    lesson: null,
    over: null,
    ...over,
  };
}

describe('detectIntent', () => {
  it.each([
    ['What should I play?', 'best'],
    ["what's the best move here", 'best'],
    ['any ideas?', 'best'],
    ['give me a hint', 'hint'],
    ['Am I in danger?', 'danger'],
    ['can you checkmate me?', 'danger'],
    ['what are you threatening', 'danger'],
    ['How do I checkmate you?', 'mate'],
    ['is there a mate', 'mate'],
    ["who's winning", 'eval'],
    ['how am I doing', 'eval'],
    ['was my move bad?', 'last'],
    ['what did I do wrong', 'last'],
    ['why did you play that', 'reply'],
    ['what opening is this', 'opening'],
    ['how does the knight move', 'piece'],
    ['what is a fork', 'define'],
    ['explain en passant', 'define'],
    ['Which piece is the strongest?', 'values'],
    ['how much is a rook worth', 'values'],
    ['What pieces do I have left?', 'pieces'],
    ['where is my queen', 'pieces'],
    ['hi', 'greet'],
    ['thanks!', 'thanks'],
    ['show me', 'reveal'],
    ['ok show me the move', 'reveal'],
    ['what are you', 'help'],
    ['tell me about the history of chess in India', 'unknown'],
  ])('%s → %s', (q, intent) => {
    expect(detectIntent(q)).toBe(intent);
  });

  it('treats "stuck" as a lesson question in the Courses', () => {
    expect(detectIntent("I'm stuck", 'learn')).toBe('lesson');
    expect(detectIntent("I'm stuck", 'play')).toBe('unknown');
  });
});

describe('grounded answers', () => {
  it('names the engine move, says why and points an arrow', () => {
    const a = answer('What should I play?', ctx({ best: 'e2e4' }));
    expect(a.sure).toBe(true);
    expect(a.text).toMatch(/^Try e4\./);
    expect(a.arrows).toEqual([{ from: 'e2', to: 'e4', kind: 'best' }]);
  });

  it('keeps a hint back until "show me"', () => {
    const a = answer('hint please', ctx({ best: 'g1f3' }));
    expect(a.text).toContain('knight on g1');
    expect(a.arrows).toBeUndefined();
    expect(a.reveal?.text).toMatch(/^Play Nf3\./);
    expect(a.reveal?.arrow).toEqual({ from: 'g1', to: 'f3', kind: 'best' });
  });

  it("doesn't suggest a move on the coach's turn", () => {
    const a = answer('what should I play', ctx({ fen: START, side: 'b', best: 'e2e4' }));
    expect(a.text).toMatch(/my move/);
    expect(a.arrows).toBeUndefined();
  });

  it('warns about a checkmate threat with a red arrow', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    const a = answer('Am I in danger?', ctx({ fen, side: 'b' }));
    expect(a.text).toMatch(/Qxf7#/);
    expect(a.arrows).toContainEqual({ from: 'h5', to: 'f7', kind: 'danger' });
  });

  it('says the king is safe at the start', () => {
    expect(answer('is my king safe', ctx()).text).toMatch(/safe/);
  });

  it('finds a mate in one and reveals it on request', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
    const a = answer('how do I checkmate you?', ctx({ fen }));
    expect(a.text).toMatch(/checkmate in one/);
    expect(a.reveal?.text).toBe('Re8# is checkmate.');
    expect(a.reveal?.arrow).toEqual({ from: 'e1', to: 'e8', kind: 'chance' });
  });

  it('spots a free piece when the engine has no answer yet', () => {
    const fen = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3';
    // Nothing to win in the first position; a loose knight on b5 in the second.
    const loose = 'rnbqkb1r/pppppppp/8/1n6/8/2N5/PPPPPPPP/R1BQKBNR w KQkq - 0 1';
    const a = answer('what should I play', ctx({ fen: loose }));
    expect(a.text).toBe('You can win my knight on b5 with Nxb5.');
    expect(a.arrows).toEqual([{ from: 'c3', to: 'b5', kind: 'chance' }]);
    expect(answer('what should I play', ctx({ fen })).sure).toBe(false);
  });

  it('says when lost material can be won back', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/R1BQKBNR w KQkq - 0 1';
    expect(answer("who's winning", ctx({ fen, score: { cp: 10 } })).text).toBe("It's about even. You're down 3 points of material for now, but you should be able to win it back.");
  });

  it('explains pieces and words', () => {
    expect(answer('how does the knight move?', ctx()).text).toMatch(/L/);
    expect(answer('what is a fork?', ctx()).text).toMatch(/two things at once/);
    expect(answer('what does stalemate mean', ctx()).text).toMatch(/draw/);
  });

  it('lists the pieces each side has', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
    expect(answer('what pieces do I have left?', ctx({ fen })).text).toBe('You have: king g1; rook e1; pawns f2, g2 and h2. I have: king g8; pawns f7, g7 and h7.');
    expect(answer('which piece is the strongest', ctx()).text).toMatch(/^The queen is the strongest piece/);
  });

  it('says who is winning in the coach\'s voice, with material', () => {
    const fen = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(answer("who's winning?", ctx({ fen, score: { cp: 900 } })).text).toBe("You're totally winning! You're up 9 points of material.");
    const pawnDown = 'rnbqkbnr/pppppppp/8/8/8/8/1PPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(answer("who's winning?", ctx({ fen: pawnDown, score: { cp: -120 } })).text).toBe("I'm clearly better. You're down a pawn.");
    expect(answer('am I winning', ctx({ score: { mate: -2 } })).text).toBe('I have a forced checkmate in 2. Look out! Material is even.');
    expect(verdict({ cp: 10 })).toBe("It's about even.");
    // Even material with a big edge says where the edge comes from.
    expect(answer("who's winning?", ctx({ score: { cp: -400 } })).text).toBe("I'm winning. Material is even, but I have threats. Check what my pieces are attacking.");
  });

  it('keeps game-over answers short', () => {
    const over = 'Checkmate. I win this one. My queen on g3 attacks your king.';
    expect(answer('what should I play?', ctx({ over })).text).toBe('The game is over, so there are no more moves to find. Start a new game and ask me again!');
    expect(answer("who's winning?", ctx({ over })).text).toBe(`The game is over. ${over}`);
  });

  it("repeats the coach's notes without doubled punctuation", () => {
    const last = { san: 'Qh5', title: 'Too early', text: 'The queen can be chased.', better: 'Nf3' };
    expect(answer('was my move bad?', ctx({ last })).text).toBe('About Qh5: Too early. The queen can be chased. Better was Nf3.');
    const great = { san: 'e4', title: 'Excellent!', text: 'Almost perfect.' };
    expect(answer('was my move good?', ctx({ last: great })).text).toBe('About e4: Excellent! Almost perfect.');
    expect(sentence('Best move!')).toBe('Best move!');
    expect(sentence('Good move')).toBe('Good move.');
  });

  it('explains the coach\'s own move with a reason', () => {
    const reply = { san: 'e5', text: 'I moved my pawn to e5.', why: 'It claims the middle of the board.' };
    expect(answer('why did you play that?', ctx({ reply })).text).toBe('I moved my pawn to e5. It claims the middle of the board.');
    const quiet = { san: 'a6', text: 'I moved my pawn to a6.', why: '', alert: 'Careful: my knight is attacking your rook on h1. Move your rook or protect it.' };
    expect(answer('why that move?', ctx({ reply: quiet })).text).toBe(
      "I moved my pawn to a6. Nothing tricky: it's just a quiet move. Careful: my knight is attacking your rook on h1. Move your rook or protect it.",
    );
  });

  it('reveals a hint as a full sentence', () => {
    const a = answer('hint', ctx({ best: 'e2e3' }));
    expect(a.reveal?.text).toBe('Play e3. The engine likes this quiet move best.');
  });

  it('helps with the lesson instead of the engine in the Courses', () => {
    const lesson = { title: 'Back-rank mate', task: 'Checkmate in one', prompt: 'Find the check on the back row.', hint: 'Use the rook.' };
    const a = answer('what should I play?', ctx({ view: 'learn', lesson, best: 'e2e4' }));
    expect(a.text).toContain('Find the check on the back row.');
    expect(a.text).toContain('Use the rook.');
    expect(a.arrows).toBeUndefined();
  });

  it('leaves open questions for the language model', () => {
    const a = answer('tell me about the history of chess in India', ctx());
    expect(a.sure).toBe(false);
    expect(a.text).toBe('');
  });

  it('knows when the game is over', () => {
    expect(answer('what should I play', ctx({ over: 'You won by checkmate.' })).text).toMatch(/game is over/);
  });
});

describe('facts for the language model', () => {
  it('writes the position in the coach\'s voice', () => {
    const f = factSheet(ctx({ best: 'e2e4', score: { cp: 20 } }));
    expect(f).toContain('GAME SO FAR:\nNo moves yet.');
    expect(f).toContain("- You play White and I play Black. It's your turn.");
    expect(f).toContain('- Your pieces: king e1; queen d1; rooks a1 and h1;');
    expect(f).toContain('- My pieces: king e8;');
    expect(f).toContain('- Material is even.');
    expect(f).toContain("- Best move for you (the engine's choice): e4. It claims the middle of the board.");
    expect(f).toContain("- Who is better: It's about even.");
    expect(f).toContain('- Your king is safe.');
    expect(f).not.toMatch(/the player/i);
  });

  it('includes threats against the player', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    expect(factSheet(ctx({ fen, side: 'b' }))).toMatch(/- Your king: .*Qxf7#/);
  });

  it('keeps a move-by-move log that only grows', () => {
    const log: LogEntry[] = [
      { no: 1, color: 'w', who: 'you', san: 'e4', note: 'Best move! It claims the middle of the board.' },
      { no: 1, color: 'b', who: 'me', san: 'e5', note: 'It claims the middle of the board.' },
      { no: 2, color: 'w', who: 'you', san: 'Qh5', note: '' },
    ];
    expect(gameLog(ctx({ log }))).toBe('1. You: e4 (Best move! It claims the middle of the board.)\n1... Me: e5 (It claims the middle of the board.)\n2. You: Qh5');
    // The text for the first moves stays the same as moves are added, so the model can reuse what it read.
    const before = factSheet(ctx({ log: log.slice(0, 2) }));
    const after = factSheet(ctx({ log }));
    const logPart = (t: string) => t.slice(0, t.indexOf('\n\nRIGHT NOW'));
    expect(logPart(after).startsWith(logPart(before))).toBe(true);
  });

  it("puts the engine's view last, so what was read ahead is the start of the full facts", () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const full = ctx({ fen, best: 'g1f3', score: { cp: 30 }, log: [{ no: 1, color: 'w', who: 'you', san: 'e4', note: '' }] });
    const ahead = buildMessages([], '', { ...full, best: null, score: null })[0].content;
    const asked = buildMessages([], 'what now?', full)[0].content;
    expect(asked.startsWith(ahead)).toBe(true);
    expect(asked.slice(ahead.length)).toBe("\n- Who is better: It's about even.\n- Best move for you (the engine's choice): Nf3. It brings your knight into the game.");
  });

  it('drops old moves twenty at a time in long games', () => {
    const long: LogEntry[] = Array.from({ length: 45 }, (_, i) => ({ no: Math.floor(i / 2) + 1, color: i % 2 ? 'b' : 'w', who: i % 2 ? 'me' : 'you', san: 'a3', note: '' }));
    const text = gameLog(ctx({ log: long }));
    expect(text.split('\n')[0]).toBe('(The first 20 moves are left out.)');
    expect(text.split('\n')).toHaveLength(26);
    expect(gameLog(ctx({ log: long.slice(0, 40) })).split('\n')).toHaveLength(40);
  });

  it('puts the rules and facts first, then the conversation, then the question', () => {
    const msgs = buildMessages(
      [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'Hello!' },
      ],
      'why is the center important?',
      ctx(),
    );
    expect(msgs[0].role).toBe('system');
    expect(msgs[0].content).toMatch(/^You are Coach[\s\S]*\n\nGAME SO FAR:\nNo moves yet\.\n\nRIGHT NOW:\n- You play White/);
    expect(msgs[1]).toEqual({ role: 'user', content: 'hi' });
    expect(msgs.at(-1)).toEqual({ role: 'user', content: 'why is the center important?' });
  });

  it('tidies model replies', () => {
    expect(tidyReply('**Great** question!\n- Develop your knights.\n- Castle early.')).toBe('Great question! Develop your knights. Castle early.');
    expect(tidyReply('One. Two. Three. Four. Five.', 3)).toBe('One. Two. Three.');
    expect(tidyReply("The player has a good position. The player's knight is strong.")).toBe('You have a good position. Your knight is strong.');
  });
});
