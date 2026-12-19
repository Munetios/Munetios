const SOUNDS = { chime: [880, 1320], soft: [523, 659], bell: [1046, 1568], pop: [660, 990] };

// Jingle Bells, with a quiet upper partial for the bell attack.
const CHRISTMAS = [[0, 659], [1, 659], [2, 659], [4, 659], [5, 659], [6, 659],
    [8, 659], [9, 784], [10, 523], [11, 587], [12, 659]];

export async function playMailSound({ sound, soundAsset }) {
    if (sound === "none") return;
    if (soundAsset) {
        const audio = new Audio(`/api/mail/v1/assets/${encodeURIComponent(soundAsset)}`);
        await audio.play();
        return;
    }
    const context = new AudioContext();
    const origin = context.currentTime;
    function tone(frequency, offset, volume, duration) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        gain.connect(context.destination);
        const start = origin + offset;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        oscillator.start(start);
        oscillator.stop(start + duration + 0.02);
        return oscillator;
    }
    let last;
    if (sound === "christmas") {
        for (const [beat, frequency] of CHRISTMAS) {
            const offset = beat * 0.13;
            tone(frequency * 2.01, offset, 0.035, 0.18);
            last = tone(frequency, offset, 0.105, beat === 12 ? 0.65 : 0.36);
        }
    } else {
        (SOUNDS[sound] || SOUNDS.chime).forEach((frequency, index) => {
            last = tone(frequency, index * 0.14, 0.12, 0.3);
        });
    }
    const close = () => { void context.close().catch(() => {}); };
    const timeout = setTimeout(close, 5000);
    last.onended = () => {
        clearTimeout(timeout);
        close();
    };
    if (context.state === "suspended") await context.resume();
}
