import { describe, expect, it } from 'vitest';
import { answer, buildMessages, detectIntent, factSheet, tidyReply, type ChatContext } from '../src/core/chat';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function ctx(over: Partial<ChatContext> = {}): ChatContext {
  return {
    view: 'play',
    fen: START,
    side: 'w',
    moves: [],
    best: null,
    mateIn: null,
    evalText: null,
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
    expect(a.reveal?.text).toMatch(/^Nf3\./);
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

  it('counts material for "who is winning"', () => {
    const fen = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const a = answer("who's winning?", ctx({ fen, evalText: "You're winning." }));
    expect(a.text).toBe("You're winning. You're up 9 in material.");
  });

  it("repeats the coach's notes", () => {
    const last = { san: 'Qh5', title: 'Too early', text: 'The queen can be chased.', better: 'Nf3' };
    expect(answer('was my move bad?', ctx({ last })).text).toBe('About Qh5: Too early. The queen can be chased. Better was Nf3.');
    expect(answer('why did you play that?', ctx({ reply: { san: 'Nc6', text: 'I played Nc6 to guard my pawn.' } })).text).toBe('I played Nc6 to guard my pawn.');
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
  it('lists sides, pieces and the engine move', () => {
    const f = factSheet(ctx({ best: 'e2e4', moves: [], evalText: 'Even.' }));
    expect(f).toContain('The player plays White. You, the coach, play Black.');
    expect(f).toContain("It is the player's turn (White to move).");
    expect(f).toContain("The player's pieces (White): king e1; queen d1; rooks a1 and h1;");
    expect(f).toContain('Your pieces (Black): king e8;');
    expect(f).toContain('Material is even.');
    expect(f).toContain("The engine's best move for the player: e4.");
    expect(f).toContain("The player's king is safe right now.");
  });

  it('includes threats against the player', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
    expect(factSheet(ctx({ fen, side: 'b' }))).toMatch(/Danger to the player's king: .*Qxf7#/);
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
    expect(msgs[0].content).toMatch(/^You are Coach[\s\S]*\n\nFACTS:\n- The player plays White/);
    expect(msgs[1]).toEqual({ role: 'user', content: 'hi' });
    expect(msgs.at(-1)).toEqual({ role: 'user', content: 'why is the center important?' });
  });

  it('tidies model replies', () => {
    expect(tidyReply('**Great** question!\n- Develop your knights.\n- Castle early.')).toBe('Great question! Develop your knights. Castle early.');
    expect(tidyReply('One. Two. Three. Four. Five.', 3)).toBe('One. Two. Three.');
  });
});
