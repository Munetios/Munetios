'use strict';

// English dictionary and gameplay rules from the existing Munetios Meet activities.
const properNouns = (
    'aaron abigail africa alaska alice amazon amelia andrew angela apollo arizona arthur ' +
    'asia athens atlanta austin australia barcelona benjamin berlin boston brazil brooklyn california ' +
    'canada caroline charles charlotte chicago china christopher colorado daniel david denver diana ' +
    'dublin edward egypt elena elijah elizabeth emily emma europe florida france gabriel ' +
    'georgia germany grace hawaii henry houston india ireland isabella italy jackson jacob ' +
    'james japan jennifer jessica jordan joseph julia julian katherine london losangeles lucas ' +
    'madrid maria mary matthew melbourne mexico michael miami milan montana munetios nevada ' +
    'newyork noah olivia orlando oscar paris patrick peter portugal rome samuel seattle ' +
    'singapore sofia spain sydney thomas tokyo victoria virginia william'
).split(/\s+/);

const compareWords = (a, b) => b.length - a.length || a.localeCompare(b, 'en');
const durations = new Set([60, 300, 600, 1800, 3600]);
const boardSizes = new Set([4, 5, 6, 7]);
const letterPool = 'EEEEEEEEEEEEAAAAAAAAAIIIIIIIIIOOOOOOOONNNNNNRRRRRRTTTTTTLLLLSSSSUUUUDDDDGGGBBCCMMPPFFHHVVWWYYKJXQZ';

let english;
let seeds;
function dictionary() {
    if (!english) {
        const words = require('an-array-of-english-words');
        english = new Set([...words, ...properNouns].filter(word => /^[a-z]{2,32}$/.test(word)));
        seeds = [...english].filter(word => word.length >= 8 && word.length <= 12);
    }
    return english;
}

function points(length) {
    return [0, 0, 100, 100, 400, 800, 1400, 2000, 3000][Math.min(length, 8)];
}

function neighbors(index, previous, size) {
    return Math.abs(Math.floor(index / size) - Math.floor(previous / size)) <= 1 &&
        Math.abs(index % size - previous % size) <= 1;
}

function letterCounts(letters) {
    const counts = new Uint8Array(26);
    for (const letter of letters) counts[letter.charCodeAt(0) - 97]++;
    return counts;
}

function fits(word, counts, scratch = new Uint8Array(26)) {
    scratch.set(counts);
    for (const letter of word) {
        if (scratch[letter.charCodeAt(0) - 97]-- === 0) return false;
    }
    return true;
}

function solutions(state) {
    const words = [];
    const letters = (state.board?.join('') ?? state.letters).toLowerCase();
    const counts = letterCounts(letters);
    const scratch = new Uint8Array(26);
    const canForm = word => word.length <= letters.length && fits(word, counts, scratch);
    if (!state.board) {
        for (const word of dictionary()) if (canForm(word)) words.push(word);
        for (const word of state.customWords) if (!dictionary().has(word) && canForm(word)) words.push(word);
        return words.sort(compareWords);
    }

    const root = new Map();
    function insert(word) {
        if (!canForm(word)) return;
        let node = root;
        for (const letter of word) {
            if (!node.has(letter)) node.set(letter, new Map());
            node = node.get(letter);
        }
        node.set('', word);
    }
    for (const word of dictionary()) insert(word);
    for (const word of state.customWords) insert(word);

    const adjacent = [...letters].map((_, index) => Array.from(letters, (_, other) => other)
        .filter(other => index !== other && neighbors(index, other, state.boardSize)));
    const used = new Uint8Array(letters.length);
    function visit(index, parent) {
        const node = parent.get(letters[index]);
        if (!node) return;
        const word = node.get('');
        if (word) {
            words.push(word);
            node.delete('');
        }
        used[index] = 1;
        for (const other of adjacent[index]) if (!used[other]) visit(other, node);
        used[index] = 0;
        if (!node.size) parent.delete(letters[index]);
    }
    for (let index = 0; index < letters.length && root.size; index++) visit(index, root);
    return words.sort(compareWords);
}

module.exports = function createWordGameReducer(type, fail) {
    const hunt = type === 'wordhunt';
    const ended = (state, time) => state.ended || time >= state.endsAt;
    const addPlayer = (state, { pid, name }) => {
        if (!state.players.has(pid)) state.players.set(pid, { pid, name, score: 0, words: [] });
    };
    return {
        create(params, ctx) {
            const duration = Number(params.durationSeconds ?? 300);
            const boardSize = Number(params.boardSize ?? 4);
            if (!durations.has(duration) || (hunt && !boardSizes.has(boardSize))) fail('invalidRequest');
            const words = dictionary();
            const state = { allowOthers: params.allowOthers !== false, players: new Map(), claimed: new Set(), endsAt: ctx.now + duration * 1000 };
            addPlayer(state, ctx.actor);
            if (hunt) {
                const customBoard = typeof params.customBoard === 'string' ? params.customBoard.toUpperCase().replace(/\s+/g, '') : '';
                if (customBoard && (!/^[A-Z]+$/.test(customBoard) || customBoard.length !== boardSize ** 2)) fail('invalidRequest');
                const customWords = typeof params.customWords === 'string' ? params.customWords.toLowerCase().split(/[\s,;]+/).filter(Boolean) : [];
                if (customWords.some(word => !/^[a-z]{2,49}$/.test(word))) fail('invalidRequest');
                state.customWords = new Set(customWords.filter(word => !words.has(word)));
                state.boardSize = boardSize;
                state.board = customBoard ? [...customBoard] : Array.from({ length: boardSize ** 2 }, (_, i) => 'GAME'[i] || letterPool[ctx.random(letterPool.length)]);
            } else {
                const seed = typeof params.creatorWord === 'string' ? params.creatorWord.trim().toLowerCase() : '';
                if (seed && !/^[a-z]{2,12}$/.test(seed)) fail('invalidRequest');
                state.customWords = new Set(seed && !words.has(seed) ? [seed] : []);
                const letters = [...(seed || seeds[ctx.random(seeds.length)]).toUpperCase()];
                for (let i = letters.length - 1; i > 0; i--) {
                    const other = ctx.random(i + 1);
                    [letters[i], letters[other]] = [letters[other], letters[i]];
                }
                state.letters = letters.join('');
                state.counts = letterCounts(state.letters.toLowerCase());
            }
            return state;
        },
        join(state, ctx) {
            if (ended(state, ctx.now)) return false;
            if (!state.allowOthers && !state.players.has(ctx.actor.pid)) fail('notAllowed');
            addPlayer(state, ctx.actor);
            return true;
        },
        apply(state, op, ctx) {
            if (op.action !== 'submit') fail('invalidRequest');
            if (ended(state, ctx.now)) fail('closed');
            const player = state.players.get(ctx.actor.pid);
            if (!player) fail('notAllowed');
            let word;
            if (hunt) {
                const path = op.path;
                if (!Array.isArray(path) || path.length < 2 || path.length > state.board.length ||
                    new Set(path).size !== path.length ||
                    !path.every((tile, i) => Number.isInteger(tile) && tile >= 0 && tile < state.board.length &&
                        (!i || neighbors(tile, path[i - 1], state.boardSize)))) {
                    return { attempt: { status: 'invalid' } };
                }
                word = path.map(tile => state.board[tile]).join('').toLowerCase();
            } else {
                word = typeof op.word === 'string' ? op.word.trim().toLowerCase() : '';
                if (!/^[a-z]{2,12}$/.test(word) || !fits(word, state.counts)) return { attempt: { status: 'invalid' } };
            }
            if (!dictionary().has(word) && !state.customWords.has(word)) return { attempt: { status: 'invalid' } };
            if (hunt ? state.claimed.has(word) : player.words.some(entry => entry.word === word)) {
                return { attempt: { status: 'duplicate' } };
            }
            const score = points(word.length);
            player.score += score;
            player.words.push({ word, score });
            if (hunt) state.claimed.add(word);
            return { attempt: { status: 'accepted' } };
        },
        view(state, ctx) {
            const finished = ended(state, ctx.now);
            const player = state.players.get(ctx.viewer.pid);
            const view = {
                allowOthers: state.allowOthers || Boolean(player), ended: finished, endsAt: state.endsAt, serverNow: ctx.now,
                board: state.board, boardSize: state.boardSize, letters: state.letters,
                dictionarySize: dictionary().size + state.customWords.size,
                player: player && { score: player.score, words: player.words },
            };
            if (finished) {
                view.results = [...state.players.values()].sort((a, b) => b.score - a.score);
                view.allWords = state.solutions ??= solutions(state);
            }
            return view;
        },
    };
};
